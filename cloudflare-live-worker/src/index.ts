import { DurableObject } from "cloudflare:workers";

export interface Env {
  LIVE_DIRECTORY: DurableObjectNamespace<LiveDirectoryDO>;
  LIVE_ROOM: DurableObjectNamespace<LiveRoomDO>;
}

export interface LiveSessionRecord {
  id: string;
  instituteId: string;
  title: string;
  description: string;
  instructorName: string;
  batchIds: string[];
  encryptedVideoId: string;
  thumbnailUrl: string;
  startedAt: string;
  isLive: boolean;
  ytChatSyncStatus: "no_api_key";
}

export interface LiveChatMessageRecord {
  id: string;
  clientMsgId?: string;
  liveClassId: string;
  senderName: string;
  senderRole: "admin" | "student";
  isGuest?: boolean;
  message: string;
  timestamp: string;
  source: "app";
}

const OBFUSCATION_SALT = "EDUPULSE_SECURE_TOKEN_v1";
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const MAX_ROOM_MESSAGES = 200;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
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
    this.broadcast({ type: "live_class_started", liveClass: session });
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
      const liveClasses = await this.listActive(role, enrolledBatchIds);
      return jsonResponse({ liveClasses });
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
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.delete("messages");
  }

  async getMessages(): Promise<LiveChatMessageRecord[]> {
    return (await this.ctx.storage.get<LiveChatMessageRecord[]>("messages")) || [];
  }

  async appendMessage(msg: LiveChatMessageRecord): Promise<LiveChatMessageRecord> {
    const list = await this.getMessages();
    if (list.some((m) => m.id === msg.id)) return msg;
    const next = [...list, msg].slice(-MAX_ROOM_MESSAGES);
    await this.ctx.storage.put("messages", next);
    await this.ctx.storage.setAlarm(Date.now() + SIX_HOURS_MS);
    this.broadcast({ type: "chat_message", message: msg });
    return msg;
  }

  async endRoom(liveClassId: string): Promise<void> {
    this.broadcast({ type: "live_class_ended", liveClassId });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "Live class ended");
      } catch {}
    }
    await this.ctx.storage.delete("messages");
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
      server.serializeAttachment({ lastSentMs: 0 });
      const history = await this.getMessages();
      try {
        server.send(JSON.stringify({ type: "chat_history", messages: history }));
      } catch {}
      return new Response(null, { status: 101, webSocket: client });
    }
    const url = new URL(request.url);
    if (url.pathname === "/messages" && request.method === "GET") {
      const messages = await this.getMessages();
      return jsonResponse({ messages });
    }
    if (url.pathname === "/append" && request.method === "POST") {
      const msg = (await request.json()) as LiveChatMessageRecord;
      const saved = await this.appendMessage(msg);
      return jsonResponse({ message: saved }, 201);
    }
    if (url.pathname === "/end" && request.method === "POST") {
      const { liveClassId } = (await request.json()) as { liveClassId: string };
      await this.endRoom(liveClassId);
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ ok: true });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    try {
      const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      const data = JSON.parse(text);

      if (data?.type === "subscribe") {
        const history = await this.getMessages();
        ws.send(JSON.stringify({ type: "chat_history", messages: history }));
        return;
      }

      if (data?.type === "chat_message" && data?.message && data?.liveClassId) {
        const att = (ws.deserializeAttachment() as { lastSentMs?: number } | null) || {};
        const now = Date.now();
        // Per-socket anti-flood throttle (900ms) for 4,000-student rooms
        if (att.lastSentMs && now - att.lastSentMs < 900 && data.senderRole !== "admin") {
          return;
        }
        ws.serializeAttachment({ lastSentMs: now });

        const cleanMsg = String(data.message).trim().slice(0, 500);
        if (!cleanMsg) return;

        const senderRole = data.senderRole === "admin" ? "admin" : "student";
        const msgObj: LiveChatMessageRecord = {
          id: `app_${now}_${Math.random().toString(36).slice(2, 7)}`,
          clientMsgId: typeof data.clientMsgId === "string" ? data.clientMsgId : undefined,
          liveClassId: String(data.liveClassId),
          senderName: String(data.senderName || "Student").trim().slice(0, 80),
          senderRole,
          isGuest: senderRole !== "admin" && Boolean(data.isGuest),
          message: cleanMsg,
          timestamp: new Date(now).toISOString(),
          source: "app",
        };
        await this.appendMessage(msgObj);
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
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    try {

    const url = new URL(request.url);
    const pathname = url.pathname;
    const instituteId = (url.searchParams.get("instituteId") || "elevate").trim() || "elevate";

    // WebSocket Upgrade (/ws)
    if (pathname === "/ws" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const liveClassId = url.searchParams.get("liveClassId");
      if (liveClassId) {
        const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${instituteId}:${liveClassId}`));
        return roomStub.fetch(request);
      }
      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(instituteId));
      return dirStub.fetch(request);
    }

    if (pathname === "/api/live/health" && request.method === "GET") {
      return jsonResponse({ ok: true, engine: "cloudflare-durable-objects" });
    }

    if (pathname === "/api/live/active" && request.method === "GET") {
      const role = url.searchParams.get("role") === "admin" ? "admin" : "student";
      const batchIdsParam = url.searchParams.get("batchIds") || "";
      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(instituteId));
      return dirStub.fetch(
        `https://do/list?role=${encodeURIComponent(role)}&batchIds=${encodeURIComponent(batchIdsParam)}`
      );
    }

    if (pathname === "/api/live/start" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const targetInstituteId =
        typeof body.instituteId === "string" && body.instituteId.trim()
          ? body.instituteId.trim()
          : instituteId;
      const videoId = extractYouTubeId(String(body.youtubeUrl || ""));
      if (!videoId) {
        return jsonResponse({ error: "Invalid YouTube stream URL or Video ID." }, 400);
      }
      const title = String(body.title || "").trim();
      if (!title) {
        return jsonResponse({ error: "Live class title is required." }, 400);
      }
      const batchIds = Array.isArray(body.batchIds) ? body.batchIds.map(String) : [];
      if (batchIds.length === 0) {
        return jsonResponse({ error: "Select at least one target batch." }, 400);
      }

      const liveClassId = `live_${Date.now()}`;
      const session: LiveSessionRecord = {
        id: liveClassId,
        instituteId: targetInstituteId,
        title,
        description: String(body.description || "Interactive Live Class Session").trim(),
        instructorName: String(body.instructorName || "Elevate Labs Faculty").trim(),
        batchIds,
        encryptedVideoId: obfuscateVideoKey(videoId),
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        startedAt: new Date().toISOString(),
        isLive: true,
        ytChatSyncStatus: "no_api_key",
      };

      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(targetInstituteId));
      await dirStub.fetch("https://do/add", {
        method: "POST",
        body: JSON.stringify(session),
      });

      const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));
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

      return jsonResponse({ liveClass: session }, 201);
    }

    if (pathname === "/api/live/stop" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const liveClassId = String(body.liveClassId || "");
      const targetInstituteId =
        typeof body.instituteId === "string" && body.instituteId.trim()
          ? body.instituteId.trim()
          : instituteId;
      if (!liveClassId) {
        return jsonResponse({ error: "liveClassId is required." }, 400);
      }
      const dirStub = env.LIVE_DIRECTORY.get(env.LIVE_DIRECTORY.idFromName(targetInstituteId));
      const remRes = await dirStub.fetch("https://do/remove", {
        method: "POST",
        body: JSON.stringify({ liveClassId }),
      });
      const remData = (await remRes.json()) as { removed?: boolean };
      if (!remData.removed) {
        return jsonResponse({ error: "Live class not found." }, 404);
      }
      const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));
      await roomStub.fetch("https://do/end", {
        method: "POST",
        body: JSON.stringify({ liveClassId }),
      });
      return jsonResponse({ ok: true, liveClassId });
    }

    const chatMatch = pathname.match(/^\/api\/live\/([^/]+)\/chat$/);
    if (chatMatch) {
      const liveClassId = decodeURIComponent(chatMatch[1]);
      const roomStub = env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${instituteId}:${liveClassId}`));

      if (request.method === "GET") {
        return roomStub.fetch("https://do/messages");
      }

      if (request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const targetInstituteId =
          typeof body.instituteId === "string" && body.instituteId.trim()
            ? body.instituteId.trim()
            : instituteId;
        const cleanMsg = String(body.message || "").trim().slice(0, 500);
        if (!cleanMsg) {
          return jsonResponse({ error: "Message cannot be empty." }, 400);
        }
        const targetRoom =
          targetInstituteId === instituteId
            ? roomStub
            : env.LIVE_ROOM.get(env.LIVE_ROOM.idFromName(`${targetInstituteId}:${liveClassId}`));

        const senderRole = body.senderRole === "admin" ? "admin" : "student";
        return targetRoom.fetch("https://do/append", {
          method: "POST",
          body: JSON.stringify({
            id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            clientMsgId: typeof body.clientMsgId === "string" ? body.clientMsgId : undefined,
            liveClassId,
            senderName: String(body.senderName || "Student").trim().slice(0, 80),
            senderRole,
            isGuest: senderRole !== "admin" && Boolean(body.isGuest),
            message: cleanMsg,
            timestamp: new Date().toISOString(),
            source: "app",
          }),
        });
      }
    }

    return jsonResponse({ error: "Not found" }, 404);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      console.error("Worker error:", message);
      return jsonResponse({ error: message }, 500);
    }
  },
};
