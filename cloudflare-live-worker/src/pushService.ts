export interface ServiceAccountJson {
  project_id: string;
  client_email: string;
  private_key: string;
}

const cachedAccessTokens = new Map<string, { token: string; expiresAt: number }>();

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export function parseServiceAccount(raw?: string): ServiceAccountJson | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as Partial<ServiceAccountJson>;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
    return {
      project_id: parsed.project_id,
      client_email: parsed.client_email,
      private_key: parsed.private_key,
    };
  } catch {
    return null;
  }
}

export async function getGoogleOAuthToken(sa: ServiceAccountJson, scope: string): Promise<string> {
  const now = Date.now();
  const cacheKey = `${sa.client_email}:${scope}`;
  const cached = cachedAccessTokens.get(cacheKey);
  if (cached && now < cached.expiresAt - 60_000) {
    return cached.token;
  }

  const iat = Math.floor(now / 1000);
  const exp = iat + 3600;
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope,
      aud: "https://oauth2.googleapis.com/token",
      iat,
      exp,
    })
  );
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => "");
    throw new Error(`Google OAuth2 failed (${tokenRes.status}): ${errText}`);
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson.access_token) {
    throw new Error("Missing access_token in OAuth2 response");
  }
  cachedAccessTokens.set(cacheKey, {
    token: tokenJson.access_token,
    expiresAt: now + Number(tokenJson.expires_in || 3600) * 1000,
  });
  return tokenJson.access_token;
}

async function getFcmAccessToken(sa: ServiceAccountJson): Promise<string> {
  return getGoogleOAuthToken(sa, "https://www.googleapis.com/auth/firebase.messaging");
}

export async function subscribeTokenToTopics(
  sa: ServiceAccountJson,
  token: string,
  topics: string[]
): Promise<string[]> {
  const accessToken = await getFcmAccessToken(sa);
  const cleanTopics = Array.from(
    new Set(
      topics
        .map((t) => String(t || "").trim().replace(/[^a-zA-Z0-9-_.~%]/g, "_"))
        .filter((t) => t.length > 0)
    )
  ).slice(0, 20);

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
  return cleanTopics;
}

export async function sendFcmTopicNotification(
  sa: ServiceAccountJson,
  payload: {
    title?: string;
    body?: string;
    action?: "send" | "retract";
    topic?: string;
    topics?: string[];
    data?: Record<string, string>;
  }
): Promise<{ ok: boolean; sentTopics: string[]; results: Array<{ topic: string; ok: boolean; status: number; result: unknown }> }> {
  const rawTopicList =
    Array.isArray(payload.topics) && payload.topics.length > 0
      ? payload.topics
      : [payload.topic || "all_users"];
  const cleanTopics = Array.from(
    new Set(
      rawTopicList
        .map((t) => String(t || "").trim().replace(/[^a-zA-Z0-9-_.~%]/g, "_"))
        .filter((t) => t.length > 0)
    )
  ).slice(0, 25);
  if (cleanTopics.length === 0) cleanTopics.push("all_users");

  const stringData = Object.fromEntries(
    Object.entries(payload.data || {}).map(([k, v]) => [String(k), String(v ?? "")])
  );
  const isRetract =
    payload.action === "retract" || stringData.action === "retract_notification";

  const cleanTitle = String(payload.title || "").slice(0, 120);
  const cleanBody = String(payload.body || "").slice(0, 300);

  const linkParams = new URLSearchParams();
  if (stringData.actionTab) linkParams.set("notifTab", stringData.actionTab);
  if (stringData.liveClassId) linkParams.set("liveClassId", stringData.liveClassId);
  if (stringData.batchId || stringData.targetBatchId) {
    linkParams.set("batchId", stringData.batchId || stringData.targetBatchId);
  }
  if (stringData.testId || stringData.targetTestId) {
    linkParams.set("testId", stringData.testId || stringData.targetTestId);
  }
  const webLink = linkParams.toString() ? `/?${linkParams.toString()}` : "/";

  const accessToken = await getFcmAccessToken(sa);
  const results = await Promise.all(
    cleanTopics.map(async (targetTopic) => {
      const messageBody = isRetract
        ? {
            topic: targetTopic,
            data: { ...stringData, action: "retract_notification" },
            android: {
              priority: "HIGH",
            },
            webpush: {
              headers: {
                Urgency: "high",
              },
            },
          }
        : {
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
          };

      const fcmRes = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ message: messageBody }),
        }
      );
      const result = await fcmRes.json().catch(() => ({}));
      return { topic: targetTopic, ok: fcmRes.ok, status: fcmRes.status, result };
    })
  );

  const sentTopics = results.filter((r) => r.ok).map((r) => r.topic);
  return {
    ok: sentTopics.length > 0,
    sentTopics,
    results,
  };
}
