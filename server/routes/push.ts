import { Router, type Request, type Response } from "express";
import crypto from "crypto";
import { verifyFirebaseToken, resolveUserRole } from "../lib/firebaseAuth.js";

const router = Router();

interface ServiceAccountCreds {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function getServiceAccount(): ServiceAccountCreds | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccountCreds>;
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      return {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, "\n"),
      };
    }
  } catch (err) {
    console.warn("[Push] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:", err);
  }
  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function getFcmAccessToken(sa: ServiceAccountCreds): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const jwt = `${signingInput}.${signature}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`OAuth token exchange failed (${tokenRes.status}): ${await tokenRes.text()}`);
  }
  const tokenJson = (await tokenRes.json()) as { access_token: string; expires_in?: number };
  cachedAccessToken = {
    token: tokenJson.access_token,
    expiresAt: Date.now() + (tokenJson.expires_in || 3600) * 1000,
  };
  return cachedAccessToken.token;
}

/**
 * Public Web Push VAPID public key lookup (returns null if project uses Firebase default VAPID key).
 */
router.get("/web-config", (_req: Request, res: Response) => {
  const vapidKey = (process.env.FIREBASE_WEB_VAPID_KEY || "").trim() || null;
  res.json({ ok: true, vapidKey });
});

/**
 * Subscribe a device FCM token (Android native or Web Push) to one or more topics (e.g. all_users, batch_<id>).
 */
router.post("/subscribe", async (req: Request, res: Response) => {
  try {
    const sa = getServiceAccount();
    if (!sa) {
      res.json({ ok: false, skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" });
      return;
    }
    const { token, topics } = (req.body || {}) as { token?: string; topics?: string[] };
    if (!token || !Array.isArray(topics) || topics.length === 0) {
      res.status(400).json({ error: "token and topics[] are required" });
      return;
    }

    const accessToken = await getFcmAccessToken(sa);
    const cleanTopics = topics
      .map((t) => String(t || "").trim().replace(/[^a-zA-Z0-9-_.~%]/g, "_"))
      .filter((t) => t.length > 0)
      .slice(0, 20);

    await Promise.all(
      cleanTopics.map((topic) =>
        fetch("https://iid.googleapis.com/iid/v1:batchAdd", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            access_token_auth: "true",
          },
          body: JSON.stringify({
            to: `/topics/${topic}`,
            registration_tokens: [token],
          }),
        })
      )
    );

    res.json({ ok: true, subscribedTopics: cleanTopics });
  } catch (err: any) {
    console.warn("[Push] Subscribe error:", err?.message || err);
    res.status(500).json({ error: err?.message || "Failed to subscribe token" });
  }
});

/**
 * Admin-only endpoint to send a background FCM push notification to a topic.
 */
router.post("/send", async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const idToken = match?.[1]?.trim();
    if (!idToken) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    const verified = await verifyFirebaseToken(idToken);
    if (!verified || resolveUserRole(verified) !== "admin") {
      res.status(403).json({ error: "Admin privileges required" });
      return;
    }

    const sa = getServiceAccount();
    if (!sa) {
      res.json({ ok: false, skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" });
      return;
    }

    const { title, body, topic = "all_users", topics, data = {} } = (req.body || {}) as {
      title?: string;
      body?: string;
      topic?: string;
      topics?: string[];
      data?: Record<string, string>;
    };

    if (!title || !body) {
      res.status(400).json({ error: "title and body are required" });
      return;
    }

    const rawTopicList = Array.isArray(topics) && topics.length > 0 ? topics : [topic];
    const cleanTopics = Array.from(
      new Set(
        rawTopicList
          .map((t) => String(t || "").trim().replace(/[^a-zA-Z0-9-_.~%]/g, "_"))
          .filter((t) => t.length > 0)
      )
    ).slice(0, 25);
    if (cleanTopics.length === 0) {
      cleanTopics.push("all_users");
    }

    const cleanTitle = String(title).slice(0, 120);
    const cleanBody = String(body).slice(0, 300);
    const stringData = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [String(k), String(v ?? "")])
    );

    const linkParams = new URLSearchParams();
    if (stringData.actionTab) linkParams.set("notifTab", stringData.actionTab);
    if (stringData.liveClassId) linkParams.set("liveClassId", stringData.liveClassId);
    if (stringData.batchId) linkParams.set("batchId", stringData.batchId);
    if (stringData.testId) linkParams.set("testId", stringData.testId);
    const webLink = linkParams.toString() ? `/?${linkParams.toString()}` : "/";

    const accessToken = await getFcmAccessToken(sa);

    const results = await Promise.all(
      cleanTopics.map(async (targetTopic) => {
        const fcmRes = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              message: {
                topic: targetTopic,
                notification: {
                  title: cleanTitle,
                  body: cleanBody,
                },
                data: stringData,
                android: {
                  priority: "HIGH",
                  notification: {
                    channel_id: "elevate_updates",
                    sound: "default",
                    ...(stringData.tagId ? { tag: `elevate-${stringData.tagId}` } : {}),
                  },
                },
                webpush: {
                  headers: {
                    Urgency: "high",
                  },
                  notification: {
                    title: cleanTitle,
                    body: cleanBody,
                    icon: "/icon-192.png",
                    badge: "/icon-192.png",
                    ...(stringData.tagId ? { tag: `elevate-${stringData.tagId}` } : {}),
                  },
                  fcm_options: {
                    link: webLink,
                  },
                },
              },
            }),
          }
        );
        const result = await fcmRes.json().catch(() => ({}));
        return { topic: targetTopic, ok: fcmRes.ok, status: fcmRes.status, result };
      })
    );

    const failed = results.filter((r) => !r.ok);
    if (failed.length === results.length) {
      res.status(failed[0].status || 500).json({ error: "FCM send failed", details: failed[0].result });
      return;
    }
    res.json({ ok: true, sentTopics: results.filter((r) => r.ok).map((r) => r.topic), results });
  } catch (err: any) {
    console.warn("[Push] Send error:", err?.message || err);
    res.status(500).json({ error: err?.message || "Failed to send push notification" });
  }
});

export default router;
