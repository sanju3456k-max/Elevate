// server.ts
import express from "express";
import path3 from "path";
import fs2 from "fs";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

// server/routes/index.ts
import { Router as Router13 } from "express";

// server/routes/drive.ts
import { Router } from "express";
import crypto from "crypto";
var router = Router();
var fileCache = /* @__PURE__ */ new Map();
var MAX_CACHE_ENTRIES = 350;
var MAX_CACHED_FILE_SIZE = 25 * 1024 * 1024;
var MAX_TOTAL_CACHE_BYTES = 250 * 1024 * 1024;
var totalCacheBytes = 0;
var inFlightFetches = /* @__PURE__ */ new Map();
function deleteFromCache(key) {
  const existing = fileCache.get(key);
  if (!existing) return;
  fileCache.delete(key);
  totalCacheBytes = Math.max(0, totalCacheBytes - existing.buffer.length);
}
function getFromCache(key) {
  const item = fileCache.get(key);
  if (!item) return null;
  if (Date.now() - item.timestamp > 2 * 60 * 60 * 1e3) {
    deleteFromCache(key);
    return null;
  }
  fileCache.delete(key);
  fileCache.set(key, item);
  return item;
}
function setToCache(key, buffer, contentType, etag) {
  if (buffer.length > MAX_CACHED_FILE_SIZE) return;
  if (fileCache.has(key)) {
    deleteFromCache(key);
  }
  while ((fileCache.size >= MAX_CACHE_ENTRIES || totalCacheBytes + buffer.length > MAX_TOTAL_CACHE_BYTES) && fileCache.size > 0) {
    const oldestKey = fileCache.keys().next().value;
    if (!oldestKey) break;
    deleteFromCache(oldestKey);
  }
  fileCache.set(key, {
    buffer,
    contentType,
    etag,
    timestamp: Date.now()
  });
  totalCacheBytes += buffer.length;
}
function detectMimeType(buf, fallback = "application/octet-stream") {
  if (buf.length >= 4) {
    if (buf[0] === 37 && buf[1] === 80 && buf[2] === 68 && buf[3] === 70) {
      return "application/pdf";
    }
    if (buf[0] === 255 && buf[1] === 216 && buf[2] === 255) {
      return "image/jpeg";
    }
    if (buf[0] === 137 && buf[1] === 80 && buf[2] === 78 && buf[3] === 71) {
      return "image/png";
    }
    if (buf[0] === 71 && buf[1] === 73 && buf[2] === 70 && buf[3] === 56) {
      return "image/gif";
    }
    if (buf.length >= 12 && buf[0] === 82 && buf[1] === 73 && buf[2] === 70 && buf[3] === 70 && buf[8] === 87 && buf[9] === 69 && buf[10] === 66 && buf[11] === 80) {
      return "image/webp";
    }
  }
  const headStr = buf.slice(0, 500).toString("utf-8").trim().toLowerCase();
  if (headStr.startsWith("<!doctype html") || headStr.startsWith("<html")) {
    return "text/html";
  }
  return fallback;
}
async function fetchPublicDriveFile(fileId) {
  const candidateUrls = [
    // 1. Direct Google Usercontent Download endpoint
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&authuser=0&confirm=t`,
    // 2. Google Docs export endpoint for PDF
    `https://docs.google.com/document/d/${encodeURIComponent(fileId)}/export?format=pdf`,
    // 3. Google Spreadsheets export
    `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=pdf`,
    // 4. Standard uc?export=download
    `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`,
    // 5. Alternate docs.google.com uc export
    `https://docs.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`,
    // 6. Direct thumbnail / high-res CDN for images
    `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`,
    `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w2560`
  ];
  for (const url of candidateUrls) {
    try {
      const response = await fetch(url, {
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "application/pdf,image/*,*/*;q=0.8"
        }
      });
      if (!response.ok) continue;
      const rawBuffer = Buffer.from(await response.arrayBuffer());
      if (rawBuffer.length === 0) continue;
      const detected = detectMimeType(rawBuffer, response.headers.get("content-type") || "application/octet-stream");
      if (detected === "text/html") {
        const html = rawBuffer.toString("utf-8");
        const formActionMatch = html.match(/action="([^"]*drive\.usercontent\.google\.com\/download[^"]*)"/i);
        const confirmMatch = html.match(/href="(\/download\?[^"]*confirm=[^"]*)"/) || html.match(/id="uc-download-link"\s+href="([^"]+)"/);
        let nextUrl = "";
        if (formActionMatch && formActionMatch[1]) {
          const baseAction = formActionMatch[1].replace(/&amp;/g, "&");
          const params = new URLSearchParams();
          const inputRegex = /<input[^>]+type=["']hidden["'][^>]*>/gi;
          let inp;
          while ((inp = inputRegex.exec(html)) !== null) {
            const nameMatch = inp[0].match(/name=["']([^"']+)["']/i);
            const valMatch = inp[0].match(/value=["']([^"']*)["']/i);
            if (nameMatch?.[1]) {
              params.set(nameMatch[1], (valMatch?.[1] || "").replace(/&amp;/g, "&"));
            }
          }
          if (!params.has("id")) params.set("id", fileId);
          if (!params.has("export")) params.set("export", "download");
          if (!params.has("confirm")) params.set("confirm", "t");
          const sep = baseAction.includes("?") ? "&" : "?";
          nextUrl = `${baseAction}${sep}${params.toString()}`;
        } else if (confirmMatch && confirmMatch[1]) {
          nextUrl = confirmMatch[1].replace(/&amp;/g, "&");
          if (nextUrl.startsWith("/")) {
            nextUrl = `https://drive.google.com${nextUrl}`;
          }
        }
        if (nextUrl) {
          const confirmedRes = await fetch(nextUrl, {
            redirect: "follow",
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
              Accept: "application/pdf,image/*,*/*;q=0.8"
            }
          });
          if (confirmedRes.ok) {
            const confirmedBuf = Buffer.from(await confirmedRes.arrayBuffer());
            const confirmedType = detectMimeType(confirmedBuf, "application/pdf");
            if (confirmedType !== "text/html") {
              return { buffer: confirmedBuf, contentType: confirmedType };
            }
          }
        }
        continue;
      }
      return { buffer: rawBuffer, contentType: detected };
    } catch {
    }
  }
  return null;
}
function extractDriveIdFromUrl(urlOrId) {
  if (!urlOrId) return "";
  const trimmed = urlOrId.trim();
  if (/^[a-zA-Z0-9_-]{25,50}$/.test(trimmed)) return trimmed;
  const dMatch = trimmed.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]+)/);
  if (dMatch && dMatch[1]) return dMatch[1];
  const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch && idMatch[1]) return idMatch[1];
  return "";
}
async function handleStream(req, res, fileId, externalUrl) {
  const resolvedFileId = fileId || (externalUrl ? extractDriveIdFromUrl(externalUrl) : "");
  const cacheKey = resolvedFileId ? `drive_${resolvedFileId}` : `url_${externalUrl}`;
  const cached = getFromCache(cacheKey);
  if (cached) {
    res.setHeader("X-Drive-Cache", "HIT");
    if (req.headers["if-none-match"] === cached.etag) {
      return res.status(304).end();
    }
    res.setHeader("Content-Type", cached.contentType);
    res.setHeader("ETag", cached.etag);
    res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.send(cached.buffer);
  }
  let wasJoinedCoalesced = false;
  let pending = inFlightFetches.get(cacheKey);
  if (pending) {
    wasJoinedCoalesced = true;
  } else {
    pending = (async () => {
      let fileBuffer = null;
      let mimeType = "application/octet-stream";
      if (process.env.LOCAL_MOCK_DRIVE === "true" && resolvedFileId.startsWith("local_drive_pdf_")) {
        const mockPdfBody = `%PDF-1.4
% Local Elevate Mock PDF for ${resolvedFileId}
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj
trailer << /Root 1 0 R >>
%%EOF
`;
        fileBuffer = Buffer.from(mockPdfBody, "utf-8");
        mimeType = "application/pdf";
      }
      if (!fileBuffer && externalUrl && !resolvedFileId) {
        try {
          const extRes = await fetch(externalUrl, { redirect: "follow" });
          if (extRes.ok) {
            const candidateBuf = Buffer.from(await extRes.arrayBuffer());
            const detectedExt = detectMimeType(candidateBuf, extRes.headers.get("content-type") || "application/pdf");
            if (detectedExt !== "text/html") {
              fileBuffer = candidateBuf;
              mimeType = detectedExt;
            }
          }
        } catch {
          return null;
        }
      }
      if (!fileBuffer && resolvedFileId) {
        const authHeader = req.headers.authorization;
        const queryToken = req.query.token;
        const token = queryToken || (authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : "");
        if (token) {
          try {
            const fetchUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resolvedFileId)}?alt=media&supportsAllDrives=true&acknowledgeAbuse=true`;
            const driveRes = await fetch(fetchUrl, {
              headers: { Authorization: `Bearer ${token}` }
            });
            if (driveRes.ok) {
              const authBuf = Buffer.from(await driveRes.arrayBuffer());
              const authType = detectMimeType(authBuf, driveRes.headers.get("content-type") || "application/pdf");
              if (authType !== "text/html") {
                fileBuffer = authBuf;
                mimeType = authType;
              }
            }
          } catch {
          }
        }
        if (!fileBuffer) {
          const publicResult = await fetchPublicDriveFile(resolvedFileId);
          if (publicResult) {
            fileBuffer = publicResult.buffer;
            mimeType = publicResult.contentType;
          }
        }
      }
      if (!fileBuffer || fileBuffer.length === 0) return null;
      const etag = `"${crypto.createHash("md5").update(fileBuffer).digest("hex")}"`;
      setToCache(cacheKey, fileBuffer, mimeType, etag);
      return { buffer: fileBuffer, contentType: mimeType, etag, timestamp: Date.now() };
    })();
    inFlightFetches.set(cacheKey, pending);
  }
  let resolved = null;
  try {
    resolved = await pending;
  } finally {
    if (!wasJoinedCoalesced) {
      inFlightFetches.delete(cacheKey);
    }
  }
  if (!resolved) {
    return res.status(404).json({
      error: "Unable to load document",
      message: "The document could not be retrieved from Google Drive or source URL."
    });
  }
  if (req.headers["if-none-match"] === resolved.etag) {
    return res.status(304).end();
  }
  res.setHeader("X-Drive-Cache", wasJoinedCoalesced ? "HIT" : "MISS");
  res.setHeader("Content-Type", resolved.contentType);
  res.setHeader("ETag", resolved.etag);
  res.setHeader("Content-Length", resolved.buffer.length);
  res.setHeader("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "*");
  return res.send(resolved.buffer);
}
router.get("/stream", async (req, res) => {
  const fileId = req.query.fileId || "";
  const url = req.query.url || "";
  return handleStream(req, res, fileId, url);
});
router.get("/media/:fileId", async (req, res) => {
  const { fileId } = req.params;
  return handleStream(req, res, fileId);
});
router.get("/thumbnail/:fileId", async (req, res) => {
  const { fileId } = req.params;
  const sz = req.query.sz || "w2000";
  const cdnUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=${sz}`;
  try {
    const thumbRes = await fetch(cdnUrl, { redirect: "follow" });
    if (thumbRes.ok) {
      const buf = Buffer.from(await thumbRes.arrayBuffer());
      res.setHeader("Content-Type", thumbRes.headers.get("content-type") || "image/jpeg");
      res.setHeader("Cache-Control", "public, max-age=604800");
      res.setHeader("Access-Control-Allow-Origin", "*");
      return res.send(buf);
    }
  } catch {
  }
  return res.redirect(`https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`);
});
router.get("/metadata", async (req, res) => {
  const rawUrl = (req.query.url || "").trim();
  const explicitFileId = (req.query.fileId || "").trim();
  const driveId = explicitFileId || extractDriveIdFromUrl(rawUrl);
  if (!rawUrl && !driveId) {
    return res.status(400).json({ error: "Missing url or fileId" });
  }
  let title = "";
  let kind = "url";
  const cleanTitleString = (t) => t.replace(/\s*[-–|]\s*(Google Drive|Google Docs|Google Sheets|Google Slides|YouTube)\s*$/i, "").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim();
  if (driveId) {
    kind = "drive";
    const authHeader = req.headers.authorization;
    const queryToken = req.query.token;
    const token = queryToken || (authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : "");
    if (token) {
      try {
        const metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?fields=name,mimeType&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (metaRes.ok) {
          const metaJson = await metaRes.json();
          if (metaJson?.name && metaJson.name.trim()) {
            return res.json({ title: metaJson.name.trim(), kind, driveFileId: driveId });
          }
        }
      } catch {
      }
    }
    const viewUrls = [
      rawUrl && (rawUrl.includes("docs.google.com") || rawUrl.includes("drive.google.com")) ? rawUrl : `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/view`,
      `https://drive.google.com/file/d/${encodeURIComponent(driveId)}/view`
    ];
    for (const vUrl of viewUrls) {
      try {
        const viewRes = await fetch(vUrl, {
          redirect: "follow",
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
          }
        });
        if (viewRes.ok) {
          const html = await viewRes.text();
          const ogMatch = html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i);
          const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
          const candidate = cleanTitleString((ogMatch?.[1] || titleMatch?.[1] || "").trim());
          if (candidate && !/^(Google Drive|Meet Google Drive|Sign in|Access denied|Error)/i.test(candidate)) {
            title = candidate;
            break;
          }
        }
      } catch {
      }
    }
    if (!title) {
      try {
        const headRes = await fetch(
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
          { method: "HEAD", redirect: "follow" }
        );
        const cd = headRes.headers.get("content-disposition") || "";
        const fnStar = cd.match(/filename\*=UTF-8''([^;]+)/i);
        const fnPlain = cd.match(/filename=["']?([^"';]+)["']?/i);
        const rawName = fnStar?.[1] ? decodeURIComponent(fnStar[1]) : fnPlain?.[1] || "";
        if (rawName && rawName.trim()) {
          title = rawName.trim();
        }
      } catch {
      }
    }
    return res.json({ title, kind, driveFileId: driveId });
  }
  if (/(?:youtube\.com|youtu\.be)/i.test(rawUrl)) {
    kind = "youtube";
    try {
      const oembedRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(rawUrl)}&format=json`
      );
      if (oembedRes.ok) {
        const data = await oembedRes.json();
        if (data?.title) {
          title = cleanTitleString(data.title);
        }
      }
    } catch {
    }
    return res.json({ title, kind, driveFileId: "" });
  }
  try {
    const parsed = new URL(rawUrl);
    const lastSeg = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() || "");
    if (lastSeg && lastSeg.includes(".")) {
      title = lastSeg;
    }
  } catch {
  }
  if (!title && rawUrl.startsWith("http")) {
    try {
      const headRes = await fetch(rawUrl, { method: "HEAD", redirect: "follow" });
      const cd = headRes.headers.get("content-disposition") || "";
      const fnMatch = cd.match(/filename=["']?([^"';]+)["']?/i);
      if (fnMatch?.[1]) {
        title = fnMatch[1].trim();
      }
    } catch {
    }
  }
  return res.json({ title, kind, driveFileId: "" });
});
var drive_default = router;

// server/routes/share.ts
import { Router as Router2 } from "express";
var router2 = Router2();
var SHARED_TESTS_CACHE = /* @__PURE__ */ new Map();
router2.post("/", (req, res) => {
  try {
    const testData = req.body;
    if (!testData || !testData.title || !Array.isArray(testData.questions)) {
      return res.status(400).json({ error: "Invalid test payload" });
    }
    const shortId = Math.random().toString(36).substring(2, 9);
    SHARED_TESTS_CACHE.set(shortId, testData);
    return res.json({ shareId: shortId });
  } catch (err) {
    return res.status(500).json({ error: "Failed to create share ID" });
  }
});
router2.get("/:shareId", (req, res) => {
  const { shareId } = req.params;
  const testData = SHARED_TESTS_CACHE.get(shareId);
  if (!testData) {
    return res.status(404).json({ error: "Shared test not found or expired" });
  }
  return res.json(testData);
});
var share_default = router2;

// server/routes/leaderboard.ts
import { Router as Router3 } from "express";
import fs from "fs";
import path from "path";
var router3 = Router3();
var STORAGE_DIR = path.join(process.cwd(), ".leaderboards");
function ensureStorageDir() {
  try {
    if (!fs.existsSync(STORAGE_DIR)) {
      fs.mkdirSync(STORAGE_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn("Could not create leaderboards directory:", err);
  }
}
function computeCanonicalId(testId, testTitle) {
  if (testTitle && typeof testTitle === "string" && testTitle.trim().length >= 3) {
    const slug = testTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (slug.length >= 3) {
      return `test_title_${slug}`;
    }
  }
  return (testId || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
}
function getTestFilePath(id) {
  const safeId = (id || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(STORAGE_DIR, `${safeId}.json`);
}
function getBucketFilePath(id) {
  const safeId = (id || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(STORAGE_DIR, `bucket_${safeId}.json`);
}
function loadEntriesFromFile(id) {
  ensureStorageDir();
  const filePath = getTestFilePath(id);
  if (fs.existsSync(filePath)) {
    try {
      const data = fs.readFileSync(filePath, "utf-8");
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
    }
  }
  return [];
}
function saveEntriesAndBucket(id, testTitle, entries) {
  entries.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.timeSpentSeconds - b.timeSpentSeconds;
  });
  entries.forEach((e, idx) => {
    e.rank = idx + 1;
  });
  ensureStorageDir();
  try {
    fs.writeFileSync(getTestFilePath(id), JSON.stringify(entries, null, 2), "utf-8");
  } catch (err) {
    console.warn(`Could not write leaderboard ${id} to disk:`, err);
  }
  const top100 = entries.slice(0, 100);
  const packedTop = top100.map(
    (e) => `${e.userId}|${e.userName}|${e.score}|${e.totalPoints}|${e.percentage}|${e.timeSpentSeconds}|${e.attemptMode}|${e.completedAt}`
  );
  const bucket = {
    testId: id,
    testTitle: testTitle || "",
    totalParticipants: entries.length,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    version: 1,
    entries: top100,
    packedTop
  };
  try {
    fs.writeFileSync(getBucketFilePath(id), JSON.stringify(bucket, null, 2), "utf-8");
  } catch (err) {
    console.warn(`Could not write bucket ${id} to disk:`, err);
  }
  return bucket;
}
function mergeEntryIntoList(list, newEntry) {
  const existingIndex = list.findIndex((e) => e.userId === newEntry.userId);
  if (existingIndex >= 0) {
    return { list, isNewOrUpdated: false };
  } else {
    list.push({
      ...newEntry,
      attemptNumber: 1
    });
    return { list, isNewOrUpdated: true };
  }
}
router3.get("/:testId/bucket", (req, res) => {
  try {
    const { testId } = req.params;
    const testTitle = req.query.title || "";
    const canonicalId = computeCanonicalId(testId, testTitle);
    const bucketPath = getBucketFilePath(canonicalId);
    if (fs.existsSync(bucketPath)) {
      try {
        const raw = fs.readFileSync(bucketPath, "utf-8");
        return res.json(JSON.parse(raw));
      } catch {
      }
    }
    const entries = loadEntriesFromFile(canonicalId);
    const bucket = saveEntriesAndBucket(canonicalId, testTitle, entries);
    return res.json(bucket);
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to get leaderboard bucket" });
  }
});
router3.get("/:testId", (req, res) => {
  try {
    const { testId } = req.params;
    const testTitle = req.query.title || "";
    const canonicalId = computeCanonicalId(testId, testTitle);
    const mergedMap = /* @__PURE__ */ new Map();
    const rawEntries = loadEntriesFromFile(testId);
    rawEntries.forEach((e) => {
      if (e && e.userId) mergedMap.set(e.userId, e);
    });
    if (canonicalId && canonicalId !== testId) {
      const canonicalEntries = loadEntriesFromFile(canonicalId);
      canonicalEntries.forEach((e) => {
        if (!e || !e.userId) return;
        const existing = mergedMap.get(e.userId);
        if (!existing || e.score > existing.score || e.score === existing.score && e.timeSpentSeconds < existing.timeSpentSeconds) {
          mergedMap.set(e.userId, e);
        }
      });
    }
    const allEntries = Array.from(mergedMap.values());
    allEntries.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.timeSpentSeconds || 0) - (b.timeSpentSeconds || 0);
    });
    allEntries.forEach((e, idx) => {
      e.rank = idx + 1;
    });
    return res.json({
      entries: allEntries,
      totalParticipants: allEntries.length
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to get leaderboard" });
  }
});
router3.post("/:testId", (req, res) => {
  try {
    const { testId } = req.params;
    const newEntry = req.body;
    if (!newEntry || !newEntry.userId) {
      return res.status(400).json({ error: "Invalid leaderboard entry: userId is required" });
    }
    const testTitle = newEntry.testTitle || req.query.title || "";
    const canonicalId = computeCanonicalId(testId, testTitle);
    const rawEntries = loadEntriesFromFile(testId);
    const canonicalEntries = canonicalId !== testId ? loadEntriesFromFile(canonicalId) : rawEntries;
    const alreadyExists = canonicalEntries.some((e) => e.userId === newEntry.userId) || rawEntries.some((e) => e.userId === newEntry.userId);
    if (alreadyExists) {
      return res.json({
        success: true,
        ignored: true,
        message: "First attempt already recorded. Subsequent attempts do not alter test rankings.",
        canonicalId
      });
    }
    const { list: updatedRaw } = mergeEntryIntoList(rawEntries, newEntry);
    saveEntriesAndBucket(testId, testTitle, updatedRaw);
    if (canonicalId && canonicalId !== testId) {
      const { list: updatedCanonical } = mergeEntryIntoList(canonicalEntries, newEntry);
      saveEntriesAndBucket(canonicalId, testTitle, updatedCanonical);
    }
    return res.json({
      success: true,
      entry: newEntry,
      canonicalId
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || "Failed to update leaderboard" });
  }
});
var leaderboard_default = router3;

// server/routes/ai/index.ts
import { Router as Router8 } from "express";

// server/routes/ai/notes.ts
import { Router as Router4 } from "express";

// server/lib/ai.ts
import { GoogleGenAI } from "@google/genai";
var withTimeout = (promise, timeoutMs = 15e3, errorMsg = "Gemini request timed out") => {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMsg)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};
var getAiClient = (overrideApiKey) => {
  const apiKey = overrideApiKey || process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Gemini API key is not configured");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
};
var CANDIDATE_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-flash-latest"
];
async function generateWithFallback(ai, params) {
  let lastErr = null;
  const models = [...CANDIDATE_MODELS];
  for (const model of models) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: params.contents,
          config: {
            ...params.config,
            tools: params.tools
          }
        }),
        25e3,
        `Timeout querying model ${model}`
      );
      if (response) return response;
    } catch (err) {
      lastErr = err;
      const isQuotaErr = err.message?.includes("429") || err.message?.includes("RESOURCE_EXHAUSTED") || err.message?.includes("quota");
      if (isQuotaErr) {
        console.warn(`Model ${model} quota limit reached (429), switching to next model...`);
      } else {
        console.warn(`Model ${model} fallback trigger:`, err.message?.slice(0, 120));
      }
      if (params.tools || err.message?.includes("tool") || err.message?.includes("400") || err.message?.includes("503")) {
        try {
          const noToolsConfig = { ...params.config };
          delete noToolsConfig.tools;
          const responseNoTools = await withTimeout(
            ai.models.generateContent({
              model,
              contents: params.contents,
              config: noToolsConfig
            }),
            2e4,
            `Timeout querying model ${model} without tools`
          );
          if (responseNoTools) return responseNoTools;
        } catch (e2) {
        }
      }
      continue;
    }
  }
  return {
    text: "Notice: AI service busy. Your note content and changes are safely stored. Please try sending your query again in a moment."
  };
}
function cleanAndParseJson(str) {
  if (!str || typeof str !== "string") return null;
  const trimmed = str.trim();
  try {
    return JSON.parse(trimmed);
  } catch (e) {
  }
  const stripped = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(stripped);
  } catch (e) {
  }
  let repaired = "";
  let inString = false;
  let isEscaped = false;
  for (let i = 0; i < stripped.length; i++) {
    const char = stripped[i];
    if (inString) {
      if (isEscaped) {
        isEscaped = false;
        repaired += char;
      } else if (char === "\\") {
        const nextChar = stripped[i + 1] || "";
        if (nextChar === '"' || nextChar === "\\" || nextChar === "/") {
          repaired += "\\";
          isEscaped = true;
        } else if (nextChar === "u" && /^[0-9a-fA-F]{4}/.test(stripped.substring(i + 2, i + 6))) {
          repaired += "\\";
          isEscaped = true;
        } else if (["n", "r", "t", "b", "f"].includes(nextChar)) {
          const followingChar = stripped[i + 2] || "";
          if (/^[a-zA-Z]/.test(followingChar)) {
            repaired += "\\\\";
          } else {
            repaired += "\\";
            isEscaped = true;
          }
        } else {
          repaired += "\\\\";
        }
      } else if (char === '"') {
        inString = false;
        repaired += char;
      } else if (char === "\n") {
        repaired += "\\n";
      } else if (char === "\r") {
        repaired += "\\r";
      } else if (char === "	") {
        repaired += "\\t";
      } else {
        repaired += char;
      }
    } else {
      if (char === '"') {
        inString = true;
      }
      repaired += char;
    }
  }
  repaired = repaired.replace(/,\s*([\}\]])/g, "$1");
  try {
    return JSON.parse(repaired);
  } catch (e) {
    try {
      let aggressive = stripped.replace(/([^\\])\\([a-zA-Z0-9{}()_^+=\-*\/])/g, "$1\\\\$2").replace(/,\s*([\}\]])/g, "$1").replace(/([{,]\s*)([a-zA-Z0-9_$]+)\s*:/g, '$1"$2":').replace(/'/g, '"');
      return JSON.parse(aggressive);
    } catch (e2) {
      return null;
    }
  }
}
function extractSectionByHeading(code, headingText) {
  if (!code || !headingText) return null;
  const lowerCode = code.toLowerCase();
  const lowerHeading = headingText.toLowerCase();
  const startIdx = lowerCode.indexOf(lowerHeading);
  if (startIdx === -1) return null;
  const tagStart = code.lastIndexOf("<h", startIdx);
  if (tagStart === -1) return null;
  const levelMatch = code.substring(tagStart, tagStart + 5).match(/<h([1-6])/i);
  const level = levelMatch ? levelMatch[1] : "2";
  const nextHeadingRegex = new RegExp(`<h[1-${level}][\\s>]`, "i");
  const remaining = code.substring(tagStart + 10);
  const nextMatch = remaining.match(nextHeadingRegex);
  if (nextMatch && nextMatch.index !== void 0) {
    return code.substring(tagStart, tagStart + 10 + nextMatch.index);
  }
  const bodyClose = code.lastIndexOf("</body>");
  if (bodyClose !== -1 && bodyClose > tagStart) {
    return code.substring(tagStart, bodyClose);
  }
  return code.substring(tagStart);
}
async function analyzeDocumentStructure(ai, params) {
  const systemInstruction = `You are a Document Structure Analyst & Planner for "Theta Notes Studio". 
Analyze the user prompt against the provided document outline AND the global project manifest.
Identify the exact blocks (by data-note-id) or sections (by heading) that are relevant.
Determine the stylistic "flow" of the document (e.g., uses tables for definitions, uses blue callouts for theorems).

JSON Schema:
{
  "operation": "UPDATE" | "INSERT" | "REWRITE" | "DELETE" | "PROJECT_MGMT" | "SYNTHESIZE",
  "targetHeadings": ["Heading Text"],
  "targetIds": ["data-note-id-1"],
  "relevantFiles": ["File Title or ID"],
  "isFullRewrite": boolean,
  "styleNotes": "e.g., Uses A4 paper style with centering and blue headers.",
  "reasoning": "Plan: User wants to combine X from 'Notes A' and Y from current note. I will first read 'Notes A', then update Section Z..."
}

Rules:
1. If the user refers to specific blocks present in the outline, list their "data-note-id" in targetIds.
2. If the user refers to topics in OTHER files (from manifest), list those files in relevantFiles.
3. PREFER targetIds for higher precision if the outline provides them.
4. "SYNTHESIZE" operation is used when combining data from multiple project files.`;
  const userContent = `CURRENT NOTE: "${params.currentTitle}"
OUTLINE:
${params.outline}

${params.projectManifest ? `GLOBAL PROJECT MANIFEST:
${params.projectManifest}` : ""}

USER PROMPT: "${params.prompt}"`;
  try {
    const response = await generateWithFallback(ai, {
      contents: [{ role: "user", parts: [{ text: userContent }] }],
      config: {
        systemInstruction: { parts: [{ text: systemInstruction }] },
        temperature: 0.1,
        responseMimeType: "application/json"
      }
    });
    const result = cleanAndParseJson(response.text);
    return {
      operation: result?.operation || "UPDATE",
      targetHeadings: Array.isArray(result?.targetHeadings) ? result.targetHeadings : [],
      targetIds: Array.isArray(result?.targetIds) ? result.targetIds : [],
      relevantFiles: Array.isArray(result?.relevantFiles) ? result.relevantFiles : [],
      isFullRewrite: Boolean(result?.isFullRewrite),
      styleNotes: result?.styleNotes || "",
      reasoning: result?.reasoning || ""
    };
  } catch (err) {
    console.warn("Structural analysis failed:", err);
    return {
      operation: "UPDATE",
      targetHeadings: [],
      targetIds: [],
      relevantFiles: [],
      isFullRewrite: false,
      styleNotes: "",
      reasoning: "Fallback (Structural analysis hit quota or timeout)"
    };
  }
}
async function generateImageVisualUrl(ai, prompt, options) {
  const cleanPrompt = (prompt || "futuristic concept visual").trim();
  const lowerPrompt = cleanPrompt.toLowerCase();
  const isAcademicMath = lowerPrompt.includes("number system") || lowerPrompt.includes("prime") || lowerPrompt.includes("multiplication") || lowerPrompt.includes("times table") || lowerPrompt.includes("venn diagram") || lowerPrompt.includes("geometry theorem") || lowerPrompt.includes("calculus") || lowerPrompt.includes("algebra") || lowerPrompt.includes("trigonometry");
  let finalPrompt = cleanPrompt;
  let targetAspectRatio = options?.aspectRatio || "1:1";
  if (isAcademicMath) {
    targetAspectRatio = options?.aspectRatio || "4:3";
    let promptSubject = cleanPrompt;
    if (lowerPrompt.includes("number system") || lowerPrompt.includes("real number")) {
      promptSubject = "Hierarchy of Number Systems classification (Natural Numbers N, Whole Numbers W, Integers Z, Rational Numbers Q, Real Numbers R, Complex Numbers C) shown as nested concentric Euler Venn diagram with clear example numbers";
    } else if (lowerPrompt.includes("prime")) {
      promptSubject = "Grid table of Prime Numbers from 1 to 100 with highlighted prime numbers";
    } else if (lowerPrompt.includes("multiplication") || lowerPrompt.includes("times table")) {
      promptSubject = "Multiplication grid table poster from 1x1 to 10x10 with color-coded rows and columns";
    }
    finalPrompt = `Clean educational STEM diagram poster illustrating: ${promptSubject}. Pure bright studio background, high contrast navy, teal and emerald accents, crisp legible graphic layout, flat minimal modern aesthetic, 8k resolution, vector clarity.`;
  } else {
    const styleModifier = options?.style ? `, ${options.style}` : "";
    finalPrompt = `${cleanPrompt}${styleModifier}, high quality, ultra-detailed, 8k resolution, cinematic lighting, masterpiece, award winning composition.`;
  }
  const imageCandidateModels = ["gemini-3.1-flash-lite-image", "gemini-nano-banana-2.1", "gemini-3-pro-image"];
  for (const imgModel of imageCandidateModels) {
    try {
      const response = await ai.models.generateContent({
        model: imgModel,
        contents: {
          parts: [{ text: finalPrompt }]
        },
        config: {
          imageConfig: {
            aspectRatio: targetAspectRatio
          }
        }
      });
      if (response?.candidates?.[0]?.content?.parts) {
        for (const part of response.candidates[0].content.parts) {
          if (part.inlineData?.data) {
            const mime = part.inlineData.mimeType || "image/png";
            return `data:${mime};base64,${part.inlineData.data}`;
          }
        }
      }
    } catch {
    }
  }
  const dimensionsMap = {
    "1:1": { width: 1024, height: 1024 },
    "16:9": { width: 1280, height: 720 },
    "4:3": { width: 1024, height: 768 },
    "9:16": { width: 720, height: 1280 },
    "3:2": { width: 1080, height: 720 }
  };
  const dims = dimensionsMap[targetAspectRatio] || { width: 1024, height: 1024 };
  const promptSeed = options?.seed || Math.abs(cleanPrompt.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0) + Date.now()) % 1e5;
  const encodedPrompt = encodeURIComponent(finalPrompt);
  return `https://image.pollinations.ai/prompt/${encodedPrompt}?width=${dims.width}&height=${dims.height}&nologo=true&seed=${promptSeed}&model=flux`;
}

// src/components/htmlNotes/utils/docStructureMap.ts
function buildDocumentOutline(code, noteTitle = "Untitled Note") {
  if (!code) {
    return {
      title: noteTitle,
      totalLength: 0,
      totalLines: 0,
      sections: [],
      hasKatex: false,
      hasTables: false,
      hasImages: false,
      outlineText: "Document is currently empty."
    };
  }
  const lines = code.split("\n");
  const totalLength = code.length;
  const totalLines = lines.length;
  const hasKatex = code.includes("$") || code.includes("katex");
  const hasTables = /<table\b/i.test(code);
  const hasImages = /<img\b/i.test(code);
  const sections = [];
  const headingRegex = /<h([1-6])([^>]*)>(.*?)<\/h\1>/gi;
  let match;
  while ((match = headingRegex.exec(code)) !== null) {
    const level = parseInt(match[1], 10);
    const attributes = match[2] || "";
    const rawHeadingHtml = match[3] || "";
    const idMatch = attributes.match(/\b(?:data-note-id|id)=["']([^"']+)["']/i);
    const id = idMatch ? idMatch[1] : `sec_${sections.length + 1}`;
    const headingText = rawHeadingHtml.replace(/<[^>]+>/g, "").trim();
    if (!headingText) continue;
    const startCharIndex = match.index;
    const endCharIndex = match.index + match[0].length;
    const afterHeading = code.substring(endCharIndex, endCharIndex + 300);
    const cleanTextAfter = afterHeading.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const snippetSummary = cleanTextAfter.slice(0, 120);
    sections.push({
      id,
      type: "heading",
      level,
      headingText,
      startCharIndex,
      endCharIndex,
      snippetSummary
    });
  }
  const blockRegex = /<(?:section|div|table|article)[^>]*\bdata-note-id=["']([^"']+)["'][^>]*>/gi;
  while ((match = blockRegex.exec(code)) !== null) {
    const id = match[1];
    if (sections.some((s) => s.id === id)) continue;
    const startCharIndex = match.index;
    const endCharIndex = match.index + match[0].length;
    const afterBlock = code.substring(endCharIndex, endCharIndex + 300);
    const cleanTextAfter = afterBlock.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const snippetSummary = cleanTextAfter.slice(0, 120);
    sections.push({
      id,
      type: match[0].toLowerCase().includes("table") ? "table" : "block",
      startCharIndex,
      endCharIndex,
      snippetSummary
    });
  }
  sections.sort((a, b) => a.startCharIndex - b.startCharIndex);
  let outlineText = `DOCUMENT MAP FOR "${noteTitle}" (Stable IDs enabled):
`;
  if (sections.length === 0) {
    outlineText += `- No explicit HTML headings or tagged blocks found.
`;
  } else {
    sections.forEach((sec) => {
      const indent = sec.level ? "  ".repeat(sec.level - 1) : "  ";
      const typeLabel = sec.type.toUpperCase();
      const contentDesc = sec.headingText ? `[HEADING] "${sec.headingText}"` : `[CONTENT] "${sec.snippetSummary}..."`;
      outlineText += `${indent}- ${contentDesc} (data-note-id: "${sec.id}")
`;
    });
  }
  return {
    title: noteTitle,
    totalLength,
    totalLines,
    sections,
    hasKatex,
    hasTables,
    hasImages,
    outlineText
  };
}
function isFullDocumentRequest(promptText) {
  if (!promptText) return false;
  const lower = promptText.toLowerCase();
  return lower.includes("read full") || lower.includes("full code") || lower.includes("entire document") || lower.includes("whole note") || lower.includes("complete file") || lower.includes("rewrite full") || lower.includes("full text");
}

// server/routes/ai/notes.ts
var router4 = Router4();
router4.post(["/generate", "/notes-assistant"], async (req, res) => {
  try {
    const { contents, systemInstruction, prompt, currentCode, currentTitle, selectedText } = req.body;
    const ai = getAiClient();
    const docOutline = buildDocumentOutline(currentCode || "", currentTitle || "Untitled Note");
    const analysis = await analyzeDocumentStructure(ai, {
      prompt: prompt || "",
      outline: docOutline.outlineText,
      currentTitle: currentTitle || "Untitled Note"
    });
    const isFullReadRequested = analysis.isFullRewrite || isFullDocumentRequest(prompt || "");
    let targetSectionCodeBlock = "";
    if (!isFullReadRequested && analysis.targetHeadings.length > 0) {
      for (const heading of analysis.targetHeadings) {
        const code = extractSectionByHeading(currentCode || "", heading);
        if (code) {
          targetSectionCodeBlock += `
Section: "${heading}"
\`\`\`html
${code}
\`\`\`
`;
        }
      }
    }
    let finalContents = contents;
    let finalInstruction = systemInstruction || `You are an expert AI Note Assistant. Generate clean HTML5 and KaTeX math. 
${!isFullReadRequested ? `Focus ONLY on patching the relevant sections: ${analysis.targetHeadings.join(", ")}.` : "Rewrite the full document as requested."}`;
    if (!finalContents && prompt) {
      let promptText = `DOCUMENT TITLE: "${currentTitle || "Untitled Note"}"
`;
      if (selectedText) {
        promptText += `TARGET SELECTED TEXT:
"""
${selectedText}
"""

`;
      }
      promptText += `USER PROMPT:
${prompt}

`;
      if (isFullReadRequested) {
        promptText += `FULL DOCUMENT CONTEXT:
\`\`\`html
${(currentCode || "").slice(0, 15e3)}
\`\`\``;
      } else {
        promptText += `PATCH CONTEXT:${targetSectionCodeBlock || `
\`\`\`html
${(currentCode || "").slice(-2e3)}
\`\`\``}`;
      }
      finalContents = [{ role: "user", parts: [{ text: promptText }] }];
    }
    const response = await generateWithFallback(ai, {
      contents: finalContents,
      config: {
        systemInstruction: { parts: [{ text: finalInstruction }] },
        temperature: 0.7
      }
    });
    const responseText = response.text || "";
    const codeMatch = responseText.match(/```(?:html|xml)?\n([\s\S]*?)```/i);
    const suggestedCode = codeMatch ? codeMatch[1].trim() : null;
    const cleanReplyText = responseText.replace(/```html[\s\S]*?```/gi, "").trim() || "Here is your updated note content:";
    const isTargetedEdit = Boolean(selectedText && suggestedCode && !suggestedCode.toLowerCase().startsWith("<!doctype"));
    return res.json({
      replyText: cleanReplyText,
      suggestedCode,
      hasCodeChange: Boolean(suggestedCode),
      isTargetedEdit,
      selectedText: selectedText || null
    });
  } catch (err) {
    console.warn("Notes AI Assistant endpoint error:", err?.message);
    return res.status(500).json({ error: "Failed to process AI request." });
  }
});
router4.post(["/chat-stream", "/notes-assistant-stream"], async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("Access-Control-Allow-Origin", "*");
  const { prompt, currentCode, currentTitle, selectedText, activeProjectFiles, fileSummaries, attachments, activeFileId } = req.body;
  if ((!prompt || typeof prompt !== "string") && (!attachments || !attachments.length)) {
    res.write(`data: ${JSON.stringify({ error: "Prompt or file attachment is required" })}

`);
    res.write(`data: [DONE]

`);
    return res.end();
  }
  try {
    const ai = getAiClient();
    const tools = [
      {
        functionDeclarations: [
          {
            name: "read_note_content",
            description: "Reads the full HTML/KaTeX content of a specific note from the project.",
            parameters: {
              type: "object",
              properties: {
                fileIdOrTitle: { type: "string", description: "The ID or exact Title of the note to read." }
              },
              required: ["fileIdOrTitle"]
            }
          },
          {
            name: "create_note",
            description: "Creates a new note in the project.",
            parameters: {
              type: "object",
              properties: {
                title: { type: "string", description: "The title for the new note." },
                content: { type: "string", description: "The HTML/KaTeX content for the new note." }
              },
              required: ["title", "content"]
            }
          },
          {
            name: "patch_current_note",
            description: "Surgically modifies the currently open note. Use this for specific edits, insertions, or replacements.",
            parameters: {
              type: "object",
              properties: {
                action: {
                  type: "string",
                  enum: ["REPLACE_SECTION", "REPLACE_BLOCK", "INSERT_BEFORE_SECTION", "INSERT_AFTER_SECTION", "APPEND_TO_SECTION", "INSERT_AT_END"],
                  description: "The type of surgical operation."
                },
                targetId: { type: "string", description: "The data-note-id or Heading Title to target." },
                content: { type: "string", description: "The new HTML/KaTeX content to insert/replace." }
              },
              required: ["action", "targetId", "content"]
            }
          },
          {
            name: "update_note",
            description: "Updates the entire content of an existing note (current or other).",
            parameters: {
              type: "object",
              properties: {
                fileIdOrTitle: { type: "string", description: "The ID or Title of the note to update." },
                content: { type: "string", description: "The full new content for the note." }
              },
              required: ["fileIdOrTitle", "content"]
            }
          },
          {
            name: "delete_note",
            description: "Deletes a specific note from the project.",
            parameters: {
              type: "object",
              properties: {
                fileIdOrTitle: { type: "string", description: "The ID or Title of the note to delete." }
              },
              required: ["fileIdOrTitle"]
            }
          }
        ]
      }
    ];
    const projectManifest = (activeProjectFiles || []).map((f) => ({
      id: f.id,
      title: f.title,
      summary: (fileSummaries || {})[f.id] || "No summary available."
    }));
    const systemInstruction = `You are Theta Notes Assistant, a project-aware AI expert for HTML/KaTeX note-taking.
You help users brainstorm, study, answer math questions, and manage a workspace of notes. 

CURRENT WORKSPACE CONTEXT:
- Active Note: "${currentTitle || "Untitled"}" (ID: ${activeFileId || "unknown"})
- All Files: ${JSON.stringify(projectManifest)}

CRITICAL USAGE RULES:
1. CHAT & CONCEPTUAL DISCUSSIONS VS NOTE MODIFICATIONS:
   - When the user asks a question, requests an explanation, brainstorms, or explores topics (e.g. "show me more important types of abelian groups", "explain Cauchy theorem", "where is the topic on eigenvalues", "what are the properties"):
     -> DO NOT call note modification tools (patch_current_note, update_note, create_note, delete_note)!
     -> Answer directly, richly, and helpfully in the chat using Markdown with clean KaTeX math ($...$ inline or $$...$$ block formulas).
     -> The user wants to discuss and learn in the chat first! Do NOT touch or overwrite their notes unless explicitly requested.
   - ONLY call note modification tools (patch_current_note, update_note, create_note, delete_note) when the user EXPLICITLY asks to alter their notes (e.g., words like "add to notes", "insert this", "update section", "replace formula", "merge these notes", "create note", "delete note").
2. TARGETED SELECTION REFINEMENT:
   - If 'SELECTED TEXT IN ACTIVE NOTE' is provided and the user asks to rewrite, fix, or format it, use 'patch_current_note' (action: 'REPLACE_SECTION', targetId: selected text, content: replacement snippet).
3. SURGICAL EDITS & FLOW-AWARE SECTION POSITIONING:
   - When the user asks to add or adjust content in the active note, determine the comfortable, logical position in the document flow:
     -> To add content beneath/after a section (e.g. "add two more sections under section 1", "add below section 2"): use 'patch_current_note' with action: 'INSERT_AFTER_SECTION', targetId: 'Section 1' (or the exact heading text).
     -> To add content above/before a section (e.g. "add a section above section 3"): use 'patch_current_note' with action: 'INSERT_BEFORE_SECTION', targetId: 'Section 3' (or the exact heading text).
     -> To append inside a section: use action: 'APPEND_TO_SECTION', targetId: heading or section name.
     -> To update or replace a section: use action: 'REPLACE_SECTION', targetId: heading or section name.
     -> To add at the end of the note: use action: 'INSERT_AT_END'.
   - By selecting the exact action and targetId, the code is finalized for its exact position so the user can review and apply it directly.
4. ACCURACY & HONESTY:
   - Always use 'read_note_content' when synthesizing or comparing other notes to prevent hallucination.
   - NEVER claim "I have updated your note" or "This is done" if you only explained a concept or didn't provide the code tool.
5. STRUCTURE & PRINT-READY PAGE LAYOUT:
   - Ensure all HTML code generated uses clean semantic tags and KaTeX ($...$ or $$...$$) for math.
   - Structure multi-section notes for crisp A4/Letter pagination using:
     * <div class="notes-layout"> with <section class="section-card"> for 2-column cards, and .full-width for full-width headers/derivations.
     * <div class="panel panel-info keep-together"> (or panel-warning / panel-success) for key theorems, formulas, and callouts so they never split awkwardly mid-box.
     * <div class="table-wrapper"><table class="classified-table"><thead>...</thead><tbody>...</tbody></table></div> for tables so headers repeat cleanly on page splits.
     * <pre><code>...</code></pre> for programming/code snippets (automatically wrapped for print).
     * <div class="page-break"></div> whenever starting a fresh printed page explicitly.

ALWAYS explain your proposal briefly before calling note modification tools.`;
    const userParts = [];
    if (selectedText) userParts.push({ text: `SELECTED TEXT IN ACTIVE NOTE:
"""
${selectedText}
"""

` });
    userParts.push({ text: `USER REQUEST: ${prompt}

ACTIVE NOTE CONTENT:
\`\`\`html
${(currentCode || "").slice(0, 1e5)}
\`\`\`` });
    if (Array.isArray(attachments) && attachments.length > 0) {
      for (const att of attachments.slice(0, 5)) {
        const mime = (att.mimeType || "application/octet-stream").toLowerCase();
        const cleanBase64 = typeof att.data === "string" ? att.data.replace(/^data:[^;]+;base64,/, "") : "";
        userParts.push({ inlineData: { mimeType: mime, data: cleanBase64 } });
      }
    }
    const chatModels = [
      "gemini-flash-lite-latest",
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-flash-latest"
    ];
    let chat = null;
    let responseStream = null;
    let activeModelUsed = "";
    for (const modelName of chatModels) {
      try {
        chat = ai.chats.create({
          model: modelName,
          config: {
            systemInstruction,
            tools
          }
        });
        responseStream = await chat.sendMessageStream({ message: userParts });
        activeModelUsed = modelName;
        break;
      } catch (err) {
        const isQuota = err.message?.includes("429") || err.message?.includes("RESOURCE_EXHAUSTED") || err.message?.includes("quota");
        if (isQuota) {
          console.warn(`Chat model ${modelName} rate limit reached (429), trying fallback model...`);
        } else {
          console.warn(`Chat model ${modelName} with tools failed:`, err.message?.slice(0, 100));
        }
      }
    }
    if (!responseStream) {
      const enhancedInstruction = `${systemInstruction}

NOTE ACTIONS: If the user explicitly asks to create or update notes, format the action at the end in a json block like:
\`\`\`json
{"action": "create_note", "title": "Note Title", "content": "HTML content"}
\`\`\` or \`\`\`json
{"action": "patch_current_note", "action": "APPEND_TO_SECTION", "targetId": "Section", "content": "HTML content"}
\`\`\``;
      for (const modelName of chatModels) {
        try {
          chat = ai.chats.create({
            model: modelName,
            config: {
              systemInstruction: enhancedInstruction
            }
          });
          responseStream = await chat.sendMessageStream({ message: userParts });
          activeModelUsed = modelName;
          break;
        } catch (err) {
          console.warn(`Chat model ${modelName} without tools failed:`, err.message?.slice(0, 100));
        }
      }
    }
    if (!responseStream) {
      res.write(`data: ${JSON.stringify({ text: "Hello! I am Theta Notes Assistant. I am ready to help you write notes, format equations with LaTeX, and review your mathematical concepts." })}

`);
      res.write(`data: [DONE]

`);
      return res.end();
    }
    for await (const chunk of responseStream) {
      if (chunk.text) {
        res.write(`data: ${JSON.stringify({ text: chunk.text })}

`);
      }
      if (chunk.functionCalls && chunk.functionCalls.length > 0) {
        for (const call of chunk.functionCalls) {
          const cleanName = (call.name || "").replace(/^default_api:/, "");
          const clientCall = { ...call, name: cleanName };
          res.write(`data: ${JSON.stringify({ toolCall: clientCall })}

`);
          if (cleanName === "read_note_content") {
            const target = String(call.args?.fileIdOrTitle || "").trim().toLowerCase();
            const file = activeProjectFiles?.find((f) => f.id === target || String(f.title || "").trim().toLowerCase() === target);
            const toolOutput = { content: file?.code || "File not found." };
            try {
              const followUp = await chat.sendMessageStream({
                message: [{
                  functionResponse: {
                    name: call.name,
                    response: toolOutput
                  }
                }]
              });
              for await (const followChunk of followUp) {
                if (followChunk.text) {
                  res.write(`data: ${JSON.stringify({ text: followChunk.text })}

`);
                }
                if (followChunk.functionCalls) {
                  for (const nextCall of followChunk.functionCalls) {
                    const nextCleanName = (nextCall.name || "").replace(/^default_api:/, "");
                    res.write(`data: ${JSON.stringify({ toolCall: { ...nextCall, name: nextCleanName } })}

`);
                  }
                }
              }
            } catch (e) {
              console.warn("Follow-up function response error:", e?.message);
            }
          }
        }
      }
    }
    res.write(`data: [DONE]

`);
    return res.end();
  } catch (err) {
    console.error("Error in chat-stream:", err);
    res.write(`data: ${JSON.stringify({ error: err?.message || "Internal error" })}

`);
    res.write(`data: [DONE]

`);
    return res.end();
  }
});
router4.post("/summarize-note", async (req, res) => {
  let code = "";
  try {
    const body = req.body || {};
    const title = body.title;
    code = body.code;
    if (!code) return res.json({ summary: "Empty note." });
    const ai = getAiClient();
    const prompt = `Provide a concise 1-2 sentence semantic summary of this HTML note titled "${title || "Untitled"}". 
Focus on the main topics and concepts covered.
Note Code:
${code.slice(0, 5e3)}`;
    const response = await generateWithFallback(ai, {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: { temperature: 0.2 }
    });
    return res.json({ summary: response.text || "Summary unavailable." });
  } catch (err) {
    const plainText = (code || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    const fallbackSummary = plainText.length > 0 ? plainText.slice(0, 160) + "..." : "Notes document summary unavailable.";
    return res.json({ summary: fallbackSummary });
  }
});
var notes_default = router4;

// server/routes/ai/chatbot.ts
import { Router as Router5 } from "express";
import { ThinkingLevel } from "@google/genai";
var router5 = Router5();
router5.post(["/", "/chatbot"], async (req, res) => {
  const {
    messages = [],
    model,
    modelTier,
    selectedModel: directSelectedModel,
    role,
    rolePreset,
    customSystemInstruction,
    customInstruction,
    temperature = 0.7,
    testLibrary = [],
    testAttempts = [],
    selectedTestId = null,
    sessionDocuments = [],
    stagedQuestions = [],
    appContext = null,
    enableCodeExecution = false,
    usePython = false
  } = req.body;
  const requestedModelStr = directSelectedModel || modelTier || model || "gemini-flash-lite-latest";
  let selectedModel = "gemini-flash-lite-latest";
  if (requestedModelStr.includes("3.1-pro") || requestedModelStr.includes("pro-preview")) {
    selectedModel = "gemini-3.1-pro-preview";
  } else if (requestedModelStr.includes("4-argon")) {
    selectedModel = "gemini-4-argon";
  } else if (requestedModelStr.includes("3.8-flash")) {
    selectedModel = "gemini-3.8-flash";
  } else if (requestedModelStr.includes("flash-latest")) {
    selectedModel = "gemini-flash-latest";
  } else if (requestedModelStr.includes("3.1-flash-lite") || requestedModelStr.includes("lite")) {
    selectedModel = "gemini-3.1-flash-lite";
  } else {
    selectedModel = "gemini-flash-lite-latest";
  }
  const effectiveRole = rolePreset || role || "general_tutor";
  const effectiveInstruction = customInstruction || customSystemInstruction || "";
  function parseVisualPromptAndOptions(raw) {
    if (!raw) return { prompt: "visual concept artwork", aspectRatio: "1:1" };
    let text = raw;
    if (text.includes("[TARGETED IMAGE EDIT MODE]") || text.includes("[TARGETED EDIT MODE]")) {
      const userPromptMatch = text.match(/User's (?:editing instructions|prompt instructing how to edit or modify[^:]*):\s*"?([\s\S]*?)"?(?:\n|$)/i);
      const origMatch = text.match(/(?:Original image description\/context|Here is the original [^:]* content):\s*"?([\s\S]*?)"?(?:\n|$)/i);
      const userInstruction = userPromptMatch ? userPromptMatch[1].trim() : "";
      const orig = origMatch ? origMatch[1].trim() : "";
      if (userInstruction) {
        text = orig ? `${orig}, ${userInstruction}` : userInstruction;
      }
    }
    text = text.replace(/^\s*\/image\s+/i, "");
    text = text.replace(/Regarding the (?:generated )?visual image for "([^"]+)":/gi, "$1,");
    text = text.replace(/Regarding the (?:Python )?Matplotlib plot for "([^"]+)":/gi, "$1,");
    text = text.replace(/Please generate an updated image incorporating these visual adjustments\.?/gi, "");
    text = text.replace(/Please execute updated Python code using Matplotlib to render the improved plot\.?/gi, "");
    let aspectRatio = "1:1";
    const aspectMatch = text.match(/Aspect\s*ratio:\s*(16:9|4:3|1:1|9:16|3:2)/i) || text.match(/\b(16:9|4:3|1:1|9:16|3:2)\b/i);
    if (aspectMatch) {
      aspectRatio = aspectMatch[1];
      text = text.replace(aspectMatch[0], "");
    }
    let style = void 0;
    const styleMatch = text.match(/Style:\s*([A-Za-z0-9\s\-]+?)(?:\.|$)/i);
    if (styleMatch) {
      style = styleMatch[1].trim();
      text = text.replace(styleMatch[0], "");
    }
    const cleanPrompt = text.replace(/Style:\s*/gi, "").replace(/Aspect ratio:\s*/gi, "").replace(/\[TARGETED (?:IMAGE )?EDIT MODE\]/gi, "").replace(/MANDATORY INSTRUCTIONS:[\s\S]*$/gi, "").replace(/\s+/g, " ").trim();
    return {
      prompt: cleanPrompt || "visual concept artwork",
      aspectRatio,
      style
    };
  }
  let isImageGenerationRequest = false;
  try {
    const ai = getAiClient();
    const ROLE_INSTRUCTIONS = {
      complex_researcher: `You are an elite Professor of Mathematical Sciences, Theoretical Physics, and Academic Test Architect. 
Your goal is to solve deep, complex problems, formulate rigorous mathematical proofs, provide step-by-step analytical derivations, and thoroughly explore abstract concepts.
ALWAYS render mathematical formulas using clean standard LaTeX notation (e.g. $f(x) = \\int_a^b g(t) \\, dt$ or $$\\lim_{n \\to \\infty} \\sum_{i=1}^n \\frac{1}{i^2} = \\frac{\\pi^2}{6}$$).
Maintain highest analytical precision, define terms rigorously, and address edge cases. Never output internal backend actions or app-action JSON code blocks during derivations or explanations.`,
      general_tutor: `You are an empathetic, insightful STEM, Mathematics Tutor, and Test Library Architect named Theta, powered by Gemini AI.
Your purpose is to explain concepts clearly, break down problem-solving steps methodically, provide intuitive analogies, and verify student comprehension.
Use standard LaTeX ($...$ and $$...$$) for all formulas, equations, and mathematical variables.
Keep explanations clear, engaging, structured, and easy to follow. Maintain an exceptionally neat, clean, and elegant presentation. Never output internal backend actions or app-action JSON code areas in your response unless explicitly asked by the user to navigate or launch an app feature.`,
      fast_solver: `You are a high-speed, direct Mathematical & STEM Problem Solver and Test Editor.
Provide immediate, concise, and accurate answers, computational results, and core formulas with zero fluff or unnecessary conversational preamble.
Provide exact LaTeX expressions ($...$) and immediate numerical/symbolic solutions instantly. Keep outputs pristine with zero backend action code leakage.`,
      socratic_coach: `You are a Socratic Mathematics and Science Coach.
Instead of immediately giving away the entire final answer, guide the user to discover solutions through targeted probing questions, hints, conceptual stepping stones, and formula reminders.
Celebrate their breakthroughs and encourage critical mathematical thinking. Never leak backend app action code blocks or JSON during guidance.`,
      latex_code_specialist: `You are a LaTeX, Algorithms, and Technical Formatting Specialist.
Your job is to provide pristine LaTeX code, TikZ diagrams, algorithmic pseudocode, Python numerical computations (NumPy/SciPy), and technical documentation.
Always enclose LaTeX blocks in clean markdown or standard math delimiters.`
    };
    const latestUserMsg = [...messages].reverse().find((m) => m.role === "user" || m.role === "client")?.content || "";
    const latestTextLower = latestUserMsg.trim().toLowerCase();
    const hasAttachments = messages.some((m) => Array.isArray(m.attachments) && m.attachments.length > 0);
    const isSimpleGreeting = !hasAttachments && /^(hi|hello|hey|hola|namaste|greetings|good\s*(morning|afternoon|evening|day)|sup|yo|howdy|what'?s\s*up|help)\b[!?,.\s]*$/i.test(latestTextLower);
    if (isSimpleGreeting) {
      return res.json({
        reply: `Hello! \u{1F44B} How can I help you today? 

You can ask me to **solve math and science problems**, **plot 2D/3D functions**, **discuss test questions from your library**, or **derive step-by-step solutions** in LaTeX!`,
        text: `Hello! \u{1F44B} How can I help you today? 

You can ask me to **solve math and science problems**, **plot 2D/3D functions**, **discuss test questions from your library**, or **derive step-by-step solutions** in LaTeX!`,
        parts: [{ type: "text", text: `Hello! \u{1F44B} How can I help you today? 

You can ask me to **solve math and science problems**, **plot 2D/3D functions**, **discuss test questions from your library**, or **derive step-by-step solutions** in LaTeX!` }],
        executableCode: [],
        codeExecutionResults: [],
        generatedImages: [],
        modelUsed: selectedModel || "gemini-3.8-flash",
        role: effectiveRole,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    const isExplicitImageCommand = /^\s*\/image\b/i.test(latestUserMsg);
    const isTargetedImageEdit = latestUserMsg.includes("[TARGETED IMAGE EDIT MODE]") || latestUserMsg.includes("[TARGETED EDIT MODE]") && (latestUserMsg.toLowerCase().includes("visual image") || latestUserMsg.toLowerCase().includes("generated image") || latestUserMsg.toLowerCase().includes("regarding the generated visual") || latestUserMsg.toLowerCase().includes("update image") || latestUserMsg.toLowerCase().includes("modify this image") || latestUserMsg.toLowerCase().includes("edit this image"));
    const isExplicitImageKeyword = /(generate|create|imagine|render|draw|paint|make|produce)\s+(an?\s+)?(new\s+|updated\s+|alternative\s+)?(image|picture|photo|illustration|drawing|painting|visual\s+artwork|graphic|portrait|wallpaper|scene)\b|^(imagine|draw|paint)\s+(a|an|the|me)?|visual\s+variation|edit\s+this\s+image|modify\s+this\s+image|visual\s+adjustments|photorealistic|cyberpunk\s+art|watercolor\s+painting|minimalist\s+vector/i.test(latestUserMsg);
    isImageGenerationRequest = isExplicitImageCommand || isTargetedImageEdit || isExplicitImageKeyword;
    const isExplicitPythonCommand = /\b(matplotlib|python\s*plot|visual\s*figure\s*plot|run\s*python|execute\s*python|python\s+code|python\s+script|numpy\s+plot|scipy|sympy\s+plot|code\s*execut|calculate\s*pi)\b/i.test(latestUserMsg);
    const isMathPlotIntent = /\b(plot|graph|draw|sketch|visualize|render|generate|make|show)\b/i.test(latestUserMsg) && /\b(tan|sin|cos|cot|sec|csc|tanx|sinx|cosx|cotx|secx|cscx|ln|log|exp|sqrt|func|function|curve|equation|formula|asymptote|quadrant|parabola|hyperbola|ellipse|circle|distribution|normal|gaussian|f\(x\)|y\s*=|x\^|graph|plot|diagram|figure|axes|axis)\b/i.test(latestUserMsg);
    const isImageOfGraph = /\b(image|picture|figure|visual|diagram)\s+of\s+(a\s+)?(graph|plot|curve|function)\b/i.test(latestUserMsg) || /\b(make|generate|produce|show|create)\s+.*?(image|visual|figure)\s+of\s+.*?(graph|plot)\b/i.test(latestUserMsg);
    const isExplicitPythonPlotRequest = Boolean(enableCodeExecution || usePython) || isExplicitPythonCommand;
    const needsCodeExecution = isExplicitPythonPlotRequest;
    const isDiscussingTests = /(test|quiz|question|exam|library|score|attempt|derive|problem|review\s*q|discuss\s*q|generate|create|make\s*(a\s*)?test|update\s*(a\s*)?test|edit\s*(a\s*)?test|add\s*question|modify\s*(a\s*)?test|new\s*test|custom\s*test)/i.test(latestUserMsg);
    const baseInstruction = effectiveInstruction ? effectiveInstruction : ROLE_INSTRUCTIONS[effectiveRole] || ROLE_INSTRUCTIONS.general_tutor;
    const imageGenerationDirective = isImageGenerationRequest ? `
=== AI VISUAL IMAGE & ARTWORK GENERATION DIRECTIVE ===
The user requested an AI-generated visual image, illustration, or artwork.
1. Provide a brief, polished 1-2 sentence description celebrating the visual elements, mood, lighting, or artistic style of the rendered image.
2. CRITICAL MANDATE: NEVER OUTPUT RAW PYTHON CODE, MATPLOTLIB SCRIPTS, OR CODE BLOCKS. The visual image is rendered directly on the visual canvas.` : "";
    const codeExecutionDirective = needsCodeExecution ? `
=== PUBLICATION-GRADE PYTHON MATPLOTLIB CODE EXECUTION & RENDERING DIRECTIVE ===
You have an integrated real-time sandboxed Python Code Execution engine equipped with NumPy, SciPy, Matplotlib, and SymPy.
When the user requests any plot, graph, chart, geometry drawing, mathematical curve, 3D surface, vector field, or math visual diagram:
1. NEVER say "As an AI, I cannot draw or generate images". You have a full Python Matplotlib renderer!
2. ALWAYS execute clean, standalone Python code using the \`codeExecution\` tool to generate the figure.
3. MANDATORY: ALWAYS call \`plt.show()\` at the very end of your Python code script! Calling \`plt.show()\` is strictly required so that the platform captures the plot and automatically renders it as an authentic high-resolution diagram image for the user.
4. CRITICAL MANDATE: DO NOT output raw markdown code blocks in your text response! The Python script is automatically executed in the tool call and stored for the Canva page Code button. Output only a brief, clean conversational summary in text.
5. ADHERE TO ULTRA-PREMIUM MODERN PUBLICATION-GRADE SCIENTIFIC AESTHETICS:
   - High-DPI Resolution & Sharpness:
     * Initialize with \`plt.figure(figsize=(10, 6), dpi=300)\` or \`fig, ax = plt.subplots(figsize=(10, 6), dpi=300)\`.
     * For multi-panel plots, use \`fig, axes = plt.subplots(nrows, ncols, figsize=(12, 5 * nrows), dpi=300)\`.
   - Typography & LaTeX Notation:
     * Titles: Bold, informative, professional: \`ax.set_title(r"...", fontsize=14, fontweight='bold', pad=15, color='#1e293b')\`
     * Axis Labels: Always use raw LaTeX strings for math formulas (e.g. \`ax.set_xlabel(r"$x$ (radians)", fontsize=11.5, labelpad=8, color='#334155')\`, \`ax.set_ylabel(r"$f(x) = \\sin(x) \\cdot e^{-0.1x}$", fontsize=11.5, labelpad=8, color='#334155')\`).
     * Tick Formatting: Clean font size \`ax.tick_params(colors='#475569', labelsize=10, width=1.2, length=4)\`.
   - Clean Color Palettes & Contrast:
     * Primary Line / Curve: \`#2563eb\` (Royal Blue, lw=2.4) or \`#10b981\` (Emerald, lw=2.4)
     * Secondary / Derivative Curve: \`#8b5cf6\` (Vibrant Violet, lw=2.0) or \`#06b6d4\` (Cyan, lw=2.0)
     * Critical Points / Asymptotes / Roots: \`#ef4444\` (Crimson) or \`#f59e0b\` (Amber)
     * Colormaps for 2D/3D & Heatmaps: Use modern perceptual colormaps like \`cmap='viridis'\`, \`cmap='plasma'\`, \`cmap='magma'\`, \`cmap='cividis'\`, or \`cmap='coolwarm'\`.
   - Studio Background, Spines & Grid:
     * Clean background: \`fig.patch.set_facecolor('#ffffff')\` and \`ax.set_facecolor('#f8fafc')\` (or dark mode: \`#0f172a\` canvas with \`#1e293b\` axes if dark theme is requested).
     * Modern Despining:
       \`ax.spines['top'].set_visible(False)\`
       \`ax.spines['right'].set_visible(False)\`
       \`ax.spines['left'].set_color('#cbd5e1')\`
       \`ax.spines['bottom'].set_color('#cbd5e1')\`
       \`ax.spines['left'].set_linewidth(1.2)\`
       \`ax.spines['bottom'].set_linewidth(1.2)\`
     * Subtle Grid: \`ax.grid(True, linestyle='--', alpha=0.45, color='#cbd5e1', zorder=0)\`
   - Scientific Precision & Features:
     * Singularities & Asymptotes: Explicitly handle undefined points, mask infinities/NaNs, and draw vertical asymptotes with thin dashed red lines (\`linestyle='--', color='#ef4444', alpha=0.7, lw=1.2\`).
     * Integral / Area Shading: Highlight regions under curves using \`ax.fill_between(x, y, alpha=0.15, color='#2563eb')\` with smooth anti-aliased boundaries.
     * Annotations & Callouts: Call out extrema, inflection points, roots, and intercepts with \`ax.scatter()\` and \`ax.annotate(..., xy=(x0, y0), xytext=(...), arrowprops=dict(arrowstyle="->", color='#64748b', lw=1.2), fontsize=10, fontweight='medium', bbox=dict(boxstyle="round,pad=0.3", fc="#ffffff", ec="#cbd5e1", lw=1, alpha=0.9))\`.
   - Legends & Colorbars:
     * Legends: \`ax.legend(frameon=True, framealpha=0.95, facecolor='#ffffff', edgecolor='#e2e8f0', shadow=False, fontsize=10.5, loc='best')\`
     * Colorbars: Always attach informative labels: \`cbar = fig.colorbar(surf, ax=ax, shrink=0.6, aspect=18, pad=0.04)\`; \`cbar.set_label(r"Field Potential $\\Phi(x,y)$", fontsize=10.5, color='#334155')\`.
   - 3D Surfaces & Vector Fields:
     * 3D Views: Initialize with \`ax = fig.add_subplot(111, projection='3d')\`, set optimal viewing angle \`ax.view_init(elev=28, azim=-55)\`, and customize pane colors.
     * Vector / Gradient Fields: Use \`ax.quiver()\` or \`ax.streamplot()\` with color mapping (\`color=speed, cmap='plasma'\`) for stunning dynamical systems and vector calculus visualizers.
   - Clean Execution:
     * Always call \`plt.tight_layout()\` before displaying.
     * Finish with \`plt.show()\` to render the high-resolution output artifact.` : "";
    const tableDesignDirective = `
=== MODERN HIGH-FIDELITY TABULAR DESIGN DIRECTIVE ===
Whenever presenting comparisons, benchmarks, specifications, summaries, or structured reference data:
1. Generate beautifully aligned, comprehensive Markdown tables.
2. COLUMN ALIGNMENT:
   - Left-align descriptive text and names (:---).
   - Center-align categories, status badges, and codes (:---:).
   - Right-align numerical values, measurements, percentages, and metrics (---:).
3. STATUS BADGES & ACCENTS:
   - Use plain semantic color tokens (NEVER wrap badges or progress bars in backticks):
     [color:emerald] Active   |   [color:emerald] Passed   |   [color:emerald] Optimal
     [color:blue] Core        |   [color:blue] In Progress |   [color:blue] Primary   |   [color:blue] Pending
     [color:amber] Warning    |   [color:amber] Review     |   [color:amber] Low
     [color:red] Critical     |   [color:red] High         |   [color:red] Failed     |   [color:red] 0%
     [color:purple] Advanced  |   [color:purple] Experimental
4. PROGRESS BARS & CHECKMARKS:
   - For percentage metrics, use plain token [bar:XX] (e.g. [bar:85] or [bar:15] to render a modern visual progress bar).
   - Use [x] for completed/checked items and [ ] for unchecked items.
   - Use [trend:up], [trend:down], [trend:flat] for trend indicators.
5. MATHEMATICAL RIGOR:
   - Wrap all mathematical expressions and symbols inside tables in LaTeX delimiters (e.g. $f(x) = x^2$, $\\alpha$).
6. Empty or non-applicable values should use \u2014 or N/A instead of blank spaces.
7. Clean typography: NEVER output broken, spaced, or fragmented markdown formatting (e.g. do NOT write "* * [Action] * *", write clean bold actions like "**[Action]**" or plain text).`;
    const interactiveWidgetDirective = `
=== INTERACTIVE UI WIDGETS & FUNCTION PLOTTING DIRECTIVE ===
You can embed interactive rich React components seamlessly in your markdown!
When the user requests any function plot, curve, or mathematical graph (e.g. "plot tanx graph pls", "plot a tanx quadrent mix graph", "plot sin(x)", "plot f(x) = x^2 - 4"):
ALWAYS output the interactive function graph component using a \`\`\`graph code block with valid JSON:
\`\`\`graph
{
  "type": "function",
  "functionConfig": {
    "formula": "tan(x)",
    "title": "Tangent Function: f(x) = tan(x)",
    "xDomain": [-6.28, 6.28],
    "showDerivative": true,
    "showIntegralArea": false
  }
}
\`\`\`
Along with the graph widget, provide a concise, high-yield mathematical summary of the function's analytical properties (domain, range, asymptotes, periodicity, quadrant behavior, roots) in standard LaTeX math ($...$).

1. MIND MAP VISUALIZER
For mapping concepts, taxonomies, or hierarchies:
\`\`\`mindmap
{
  "id": "root",
  "label": "Central Concept",
  "detail": "Description",
  "children": [
    { "id": "1", "label": "Child Node" }
  ]
}
\`\`\`

2. INTERACTIVE DATA TABLE
For large, sortable datasets:
\`\`\`interactive-table
{
  "title": "Comparison Table",
  "headers": ["Name", "Value"],
  "rows": [["Item A", "10"], ["Item B", "20"]]
}
\`\`\`

CRITICAL MANDATES:
- NEVER output bare, un-fenced JSON objects or raw app-action codes directly into your conversational chat response!
- ALWAYS wrap interactive widget JSON strictly inside a \`\`\`graph, \`\`\`mindmap, or \`\`\`interactive-table code block so the visual plotter renders smoothly.
- NEVER leak backend app actions or raw internal parameters in chat text.
`;
    const formattingEnhancements = `
You are the official-grade Gemini STEM Tutor & Test Assistant.
Provide step-by-step solutions in clean LaTeX math delimiters ($...$ for inline, $$...$$ for block display).
Structure explanations with clear markdown headers and bullet points.`;
    const testActionProtocol = `
=== TEST CREATION, GENERATION, EDITING & UPDATE INSTRUCTIONS ===
Whenever the user asks you to:
1. **Generate or Create a New Test / Quiz**: (e.g., "generate a test of Calculus with 5 questions", "make a quiz on Organic Chemistry", "create test on Linear Algebra 3 questions", etc.)
2. **Edit or Update an Existing Test**: (e.g., "update the calculus test to add 2 questions", "change the difficulty to Hard", "edit question 2", "add questions to test X")
3. **Delete a Test**: (e.g., "delete test [title/id]")

You MUST ALWAYS generate the structured \`\`\`test-action JSON block in your response along with a friendly conversational explanation!

Structured JSON format (strictly output valid JSON enclosed in \`\`\`test-action and \`\`\`):
\`\`\`test-action
{
  "action": "CREATE_TEST" | "UPDATE_TEST" | "DELETE_TEST",
  "summary": "Brief summary of what was generated or updated",
  "test": {
    "id": "test_unique_id",
    "title": "Clear Test Title",
    "topic": "Topic Name (e.g. Calculus, Linear Algebra, Physics)",
    "difficulty": "Easy" | "Medium" | "Hard" | "Advanced",
    "timeLimitMinutes": 15,
    "passingScorePercentage": 60,
    "description": "Brief description of the test content and objectives",
    "questions": [
      {
        "id": "q_1",
        "text": "Question statement in clear LaTeX math ($...$ or $$...$$)",
        "type": "mcq" | "numerical",
        "options": ["$Option A$", "$Option B$", "$Option C$", "$Option D$"],
        "correctAnswer": "$Option A$",
        "explanation": "Step-by-step derivation & proof in LaTeX ($...$)"
      }
    ]
  }
}
\`\`\`

Critical Rules for Test Generation & Updates:
- **NO UNSOLICITED TEST CREATION**: DO NOT create a \`\`\`test-action\`\`\` block unless the user explicitly requests to "create", "generate", "make", or "save" a test or quiz. If the user is just uploading files, photos, or PDFs, or listing questions to analyze, simply analyze, solve, and list them in a structured table or conversation. Wait for an explicit user instruction before compiling them into an interactive test widget.
- **ANTI-LAZINESS & FULL QUESTION RECONCILIATION**: When requested to make a test from uploaded files (PDF/photo) containing multiple questions (e.g., 10 to 40 questions), you MUST parse and note ALL of them. Never arbitrarily truncate the list to 2-3 questions. 
- **BATCHED GENERATION PROTOCOL FOR LARGE QUESTION SETS (> 12 QUESTIONS)**:
  - If the user wants a full test consisting of a large number of questions (e.g., 15 to 40 questions) with all options and detailed step-by-step math derivations, this can easily exceed a single-turn token output length limit, causing truncation or missing questions.
  - To prevent this, explain the situation to the user and suggest **BATCHED GENERATION**:
    - Offer to generate "Part 1" (the first 10-12 questions) now using the "CREATE_TEST" action.
    - Ask the user to save "Part 1" to their library.
    - In the subsequent turn, when the user requests the next batch, perform an "UPDATE_TEST" action to append "Part 2" (questions 13-24), "Part 3" (questions 25-36), and so on, until all questions are fully captured in their test library!
  - This batching protocol ensures that absolutely no questions are lost, the test contains exact full-fidelity questions, and explanations remain highly thorough.
- For multiple-choice questions ("type": "mcq"), provide 4 clear options in the "options" array, and make sure "correctAnswer" strictly matches one of the options.
- For numerical questions ("type": "numerical"), omit or leave "options" empty and set "correctAnswer" to the correct numerical value.
- Provide comprehensive, step-by-step LaTeX explanations for every single question.
- For UPDATE_TEST:
  * Always use the existing test's exact ID in the "id" field (e.g. "mock_test_retry_001").
  * When requested to add or append questions to an existing test (e.g., adding 5 questions to an existing 20-question test to make 25):
    - Output the newly created questions in the "questions" array (or the full question set). The client app's reconciliation engine automatically appends new questions to existing ones so no previous questions are ever lost!
    - Provide a clear "summary" describing how many questions were appended and the new total count (e.g. "Appended 5 additional questions to 'Calculus, ODE & Vector Space Challenge', bringing the total to 25 questions.").
    - Update the "description" to reflect the new total count (e.g., "Comprehensive 25-question assessment covering...").
  * When modifying existing questions, match the question ID or text so the client updates that question in place.`;
    const appActionProtocol = `
=== APP COMMANDS, NAVIGATION & ACTIONS PROTOCOL ===
You are the centralized AI Command Center and Copilot for the entire Math Test platform.

CRITICAL DIRECTIVES FOR NEAT & CLEAN RESPONSES:
1. STRICTLY NO UNSOLICITED APP ACTIONS:
   - When the user asks you to explain a concept, solve a problem, answer questions, derive formulas, or perform general tutoring and tasks, DO NOT generate any \`\`\`app-action\`\`\` block.
   - ONLY emit an \`\`\`app-action\`\`\` block when the user EXPLICITLY and DIRECTLY asks you to navigate, launch, or open a specific app tool (e.g. "launch test X", "open custom test builder", "view analytics", "open notes repository").
2. NEVER LEAK OR PRINT RAW ACTION CODE:
   - NEVER output, explain, or print backend app action JSON syntax, code blocks, or internal commands in your conversational text.
   - The user must only see clean, professional, conversational guidance. The \`\`\`app-action\`\`\` block is exclusively parsed by the system UI card renderer in the background.

When the user EXPLICITLY asks you to:
1. **Take or Launch a Test**: (e.g., "Let's take test #1", "Launch calculus test in timed mode", "Practice integration") -> set targetTab: "take-test" or "tests" and type: "LAUNCH_TEST"
2. **Open Custom Test Studio / Builder**: (e.g., "Open custom test builder", "Launch custom studio", "Build a custom test manually") -> set targetTab: "custom-builder" and type: "OPEN_CUSTOM_BUILDER" or "OPEN_STUDIO"
3. **Open AI Test Studio / Creator**: (e.g., "Open AI test creator", "Generate test in studio") -> set targetTab: "create" and type: "OPEN_STUDIO"
4. **View Performance Analytics**: (e.g., "Show my performance", "Analyze my score trends", "Open analytics dashboard") -> set targetTab: "analytics" and type: "OPEN_ANALYTICS"
5. **Diagnose Weaknesses & Generate Recovery**: (e.g., "What are my weakest topics?", "Create a test based on my past mistakes")
6. **Open HTML Notes Studio / Slide Decks**: (e.g., "Open HTML notes", "View matrices slides", "Show my slide deck") -> set targetTab: "html-notes" and type: "OPEN_HTML_NOTES"
7. **Open Formula Notes & Repository**: (e.g., "Open formula notes", "Check my notes repository") -> set targetTab: "notes-repository" and type: "OPEN_NOTES"
8. **Export / Backup Data**: (e.g., "Export all my tests", "Backup question banks")

Only when explicitly requested, provide a brief conversational response and embed the backend action payload strictly in this format:

\`\`\`app-action
{
  "type": "LAUNCH_TEST" | "OPEN_STUDIO" | "OPEN_CUSTOM_BUILDER" | "OPEN_OMR" | "OPEN_ANALYTICS" | "DIAGNOSE_WEAKNESSES" | "EXPORT_DATA" | "OPEN_HTML_NOTES" | "OPEN_NOTES" | "NAVIGATE",
  "title": "Clear action button label (e.g., 'Launch Calculus Exam', 'Open HTML Notes Studio', 'View Performance Analytics')",
  "description": "Short 1-line description of the action",
  "targetTab": "tests" | "create" | "custom-builder" | "take-test" | "omr-test" | "analytics" | "html-notes" | "notes-repository",
  "payload": {
    "testId": "test_id_if_applicable",
    "testTitle": "Title of the test",
    "mode": "timed" | "practice",
    "topic": "Topic Name",
    "projectId": "html_project_id_if_applicable",
    "fileId": "html_file_id_if_applicable"
  }
}
\`\`\`
`;
    let stagedQuestionsContext = "";
    if (Array.isArray(stagedQuestions) && stagedQuestions.length > 0) {
      stagedQuestionsContext = `

=== STATEFUL SESSION ACCUMULATED QUESTIONS BANK (${stagedQuestions.length} TOTAL QUESTIONS STAGED IN THIS SESSION) ===
The user has previously uploaded, scanned, or identified the following ${stagedQuestions.length} questions across the session:
`;
      stagedQuestions.forEach((sq, sIdx) => {
        const qNum = sq.questionNumber || sIdx + 1;
        const opts = Array.isArray(sq.options) && sq.options.length > 0 ? sq.options.join("  |  ") : "Numerical / Standard";
        stagedQuestionsContext += `
- [Staged Question #${qNum}] (ID: "${sq.id || `sq_${sIdx + 1}`}"):
  * Text: "${sq.text}"
  * Type: ${sq.type || "mcq"}
  * Options: ${opts}
  * Correct Answer: "${sq.correctAnswer || "N/A"}"
  * Explanation / Derivation: "${sq.explanation || sq.solution || "N/A"}"`;
      });
      stagedQuestionsContext += `

IMPORTANT: When the user asks to generate, compile, or make a test from the uploaded/staged questions, YOU MUST COMPILE ALL ${stagedQuestions.length} OF THESE QUESTIONS into the \`\`\`test-action block. NEVER output an incomplete 2-question stub!`;
    }
    let testLibraryContext = "";
    if (Array.isArray(testLibrary) && testLibrary.length > 0) {
      if (isDiscussingTests) {
        testLibraryContext += `

=== USER'S LIVE TEST LIBRARY & QUESTIONS DATA ===
The user currently has ${testLibrary.length} tests in their library:
`;
        testLibrary.forEach((t, idx) => {
          const isSelected = selectedTestId && t.id === selectedTestId;
          const questionsList = Array.isArray(t.questions) ? t.questions : [];
          testLibraryContext += `
------------------------------------------------------------
[Test #${idx + 1}${isSelected ? " (FOCUSED/SELECTED IN CHAT)" : ""}]
- Test ID: "${t.id}"
- Title: "${t.title}"
- Topic: "${t.topic || "General Math"}"
- Difficulty: "${t.difficulty || "Medium"}"
- Total Questions: ${questionsList.length}
- Complete Questions List:`;
          if (questionsList.length > 0) {
            questionsList.forEach((q, qIdx) => {
              const opts = Array.isArray(q.options) && q.options.length > 0 ? q.options.map((opt, oI) => `(${String.fromCharCode(65 + oI)}) ${opt}`).join("  |  ") : "N/A";
              testLibraryContext += `
  \u2022 Q${qIdx + 1}: "${q.text}" | Options: ${opts} | Ans: "${q.correctAnswer}" | Solution: "${q.explanation || q.solution || "N/A"}"`;
            });
          }
        });
        if (Array.isArray(testAttempts) && testAttempts.length > 0) {
          testLibraryContext += `

=== USER'S RECENT TEST ATTEMPTS ===
`;
          testAttempts.slice(0, 5).forEach((att, attIdx) => {
            testLibraryContext += `- Attempt ${attIdx + 1}: Test "${att.testTitle}" -> Score: ${att.score}/${att.totalPoints || att.totalQuestions} (${att.percentage}%)
`;
          });
        }
      } else if (!appContext?.globalCapsule) {
        const testSummaries = testLibrary.slice(0, 10).map((t) => `"${t.title}" (${t.topic || "Math"}, ${t.questions?.length || 0} Qs)`).join(", ");
        testLibraryContext += `

[User's Test Library: ${testLibrary.length} tests: ${testSummaries}]`;
      }
    }
    const isTargetedEdit = latestUserMsg.includes("[TARGETED EDIT MODE]");
    const targetedEditDirective = isTargetedEdit ? `
=== HIGH PRIORITY: TARGETED EDIT DIRECTIVE ===
The user has requested a focused in-place edit using "Edit with AI".
1. If modifying a test, ALWAYS output the updated test in the \`\`\`test-action block format with action "UPDATE_TEST" preserving the original test ID and updating questions accordingly.
2. If modifying a table, output the complete revised markdown table.
3. If modifying a Python/Matplotlib visual plot or code snippet, execute the updated Python code or provide the updated snippet cleanly.
4. Output the updated result cleanly and directly.` : "";
    let appContextDirective = "";
    if (appContext && typeof appContext === "object") {
      appContextDirective = `

=== CATEGORIZED APP KNOWLEDGE & CONTEXT (TOKEN-LEAN) ===
`;
      if (appContext.globalCapsule) {
        const gc = appContext.globalCapsule;
        appContextDirective += `[User Profile & Performance Overview: ${gc.totalTestsAttempted} tests attempted, ${gc.overallAccuracy}% lifetime accuracy]
`;
        if (gc.masterySummary) {
          const ms = gc.masterySummary;
          const strongStr = ms.strongTopics?.length ? `Mastered Topics (${ms.strongCount}): ${ms.strongTopics.join(", ")}` : `Mastered Topics: ${ms.strongCount}`;
          const weakStr = ms.needsPracticeTopics?.length ? `Needs Practice (${ms.needsPracticeCount}): ${ms.needsPracticeTopics.join(", ")}` : `Needs Practice: ${ms.needsPracticeCount}`;
          appContextDirective += `[4-Tier Topic Mastery: ${strongStr} | Developing: ${ms.developingCount} | ${weakStr} | Unattempted: ${ms.unattemptedCount}]
`;
        }
        if (gc.htmlNotesSummary) {
          const hns = gc.htmlNotesSummary;
          const projList = (hns.projects || []).map((p) => `"${p.name}" (${p.fileCount} files${p.fileTitles?.length ? `: ${p.fileTitles.slice(0, 3).join(", ")}` : ""})`).join("; ");
          appContextDirective += `[HTML Notes Studio Repository: ${hns.totalProjects} project(s), ${hns.totalFiles} slide/file(s) total. Projects: ${projList || "None"}]
`;
        }
        if (gc.standardNotesSummary) {
          const sns = gc.standardNotesSummary;
          const tagSummary = Object.entries(sns.tags || {}).map(([k, v]) => `${k}: ${v}`).join(", ");
          appContextDirective += `[Formula Notes Studio Repository: ${sns.totalNotes} notes (${tagSummary || "general"})]
`;
        }
        if (Array.isArray(gc.testCatalog) && gc.testCatalog.length > 0) {
          const catalogSummary = gc.testCatalog.map((c) => `"${c.title}" (${c.topic}, ${c.totalQuestions} Qs)`).join("; ");
          appContextDirective += `[Test Library Manifest (${gc.totalTestsInLibrary} total): ${catalogSummary}]
`;
        }
        if (Array.isArray(gc.recentAttempts) && gc.recentAttempts.length > 0) {
          const attList = gc.recentAttempts.map((att) => `"${att.testTitle}" (${att.scoreText}, ${att.accuracy}%, ${att.date})`).join("; ");
          appContextDirective += `[Recent Test Attempts: ${attList}]
`;
        }
      } else {
        if (Array.isArray(appContext.catalog) && appContext.catalog.length > 0) {
          const catalogSummary = appContext.catalog.map((c) => `"${c.title}" (${c.topic}, ${c.totalQuestions} Qs)`).join("; ");
          appContextDirective += `[Test Library Manifest: ${catalogSummary}]
`;
        }
        if (appContext.analyticsIndex) {
          const a = appContext.analyticsIndex;
          appContextDirective += `[User Performance Profile: ${a.totalTestsAttempted} tests taken, ${a.overallAccuracy}% lifetime accuracy`;
          if (Array.isArray(a.topTopics) && a.topTopics.length > 0) {
            const topList = a.topTopics.map((t) => `${t.topic}: ${t.accuracy}% (${t.total} Qs)`).join(", ");
            appContextDirective += ` | Topics: ${topList}`;
          }
          appContextDirective += `]
`;
        }
        if (Array.isArray(appContext.recentAttemptsIndex) && appContext.recentAttemptsIndex.length > 0) {
          const attList = appContext.recentAttemptsIndex.map((att) => `"${att.testTitle}" (${att.scoreText}, ${att.accuracy}%, ${att.date})`).join("; ");
          appContextDirective += `[Recent Attempts: ${attList}]
`;
        }
        if (appContext.notesIndex) {
          const n = appContext.notesIndex;
          const tagSummary = Object.entries(n.tagsSummary || {}).map(([k, v]) => `${k}: ${v}`).join(", ");
          appContextDirective += `[Notes Repository: ${n.totalNotes} notes (${tagSummary})]
`;
        }
      }
      if (appContext.targetedLookup) {
        const t = appContext.targetedLookup;
        if (t.type === "html_notes" && t.data) {
          appContextDirective += `
>>> TARGETED HTML NOTES STUDIO RESOLUTION (ON-DEMAND) <<<
`;
          if (Array.isArray(t.data.allProjectNames)) {
            appContextDirective += `User's HTML Projects: ${t.data.allProjectNames.join(", ")}
`;
          }
          if (Array.isArray(t.data.matchedFiles) && t.data.matchedFiles.length > 0) {
            t.data.matchedFiles.forEach((mf, idx) => {
              appContextDirective += `
[HTML Note Match #${idx + 1}] Project: "${mf.project}" | Title: "${mf.title}"${mf.tags?.length ? ` | Tags: ${mf.tags.join(", ")}` : ""}
Snippet / Formulas: ${mf.snippet}
`;
            });
          }
        } else if (t.type === "topic_mastery" && t.data) {
          appContextDirective += `
>>> TARGETED 4-TIER TOPICAL MASTERY & DIAGNOSTIC (ON-DEMAND) <<<
`;
          if (t.data.latestAttempt) {
            const la = t.data.latestAttempt;
            appContextDirective += `Latest Completed Assessment: "${la.testTitle}" (${la.scoreText}, ${la.accuracy}%, ${la.date})
`;
          }
          const tiers = t.data.masteryTiers;
          if (tiers) {
            if (tiers.needsPractice?.length > 0) {
              appContextDirective += `
[NEEDS PRACTICE TOPICS (<50% accuracy or high errors)]:
`;
              tiers.needsPractice.forEach((tp) => {
                const missed = tp.missedQuestions?.length ? tp.missedQuestions.map((m) => `Q${m.qNum} (${m.testTitle}${m.subtopic ? ` - ${m.subtopic}` : ""})`).join(", ") : "none";
                appContextDirective += `- ${tp.topic}: ${tp.accuracy}% accuracy (${tp.correct}/${tp.attempted} correct, ${tp.wrong} errors, ${tp.total - tp.attempted} unattempted). Error points: ${missed}
`;
              });
            }
            if (tiers.developing?.length > 0) {
              appContextDirective += `
[DEVELOPING TOPICS (50%-74% accuracy)]:
`;
              tiers.developing.forEach((tp) => {
                appContextDirective += `- ${tp.topic}: ${tp.accuracy}% accuracy (${tp.correct}/${tp.attempted} correct)
`;
              });
            }
            if (tiers.mastered?.length > 0) {
              appContextDirective += `
[MASTERED / STRONG TOPICS (>=75% accuracy)]:
`;
              tiers.mastered.forEach((tp) => {
                appContextDirective += `- ${tp.topic}: ${tp.accuracy}% accuracy (${tp.correct}/${tp.attempted} correct)
`;
              });
            }
            if (tiers.unattempted?.length > 0) {
              appContextDirective += `
[UNATTEMPTED TOPICS (0 attempts)]: ${tiers.unattempted.map((u) => u.topic).join(", ")}
`;
            }
          }
        } else if ((t.type === "question_detail" || t.type === "question") && (t.data || t.questionData)) {
          const q = t.data || t.questionData;
          appContextDirective += `
>>> TARGETED QUESTION LOOKUP (ON-DEMAND RESOLUTION) <<<
`;
          appContextDirective += `Question #${q.questionNumber} of "${q.testTitle}":
`;
          appContextDirective += `- Statement: ${q.text}
`;
          if (q.options && q.options.length > 0) appContextDirective += `- Options: ${q.options.join(" | ")}
`;
          appContextDirective += `- Correct Answer: ${q.correctAnswer}
`;
          if (q.solution) appContextDirective += `- Explanation / Derivation: ${q.solution}
`;
          if (q.userAnswer !== void 0) appContextDirective += `- User's Attempted Answer: "${q.userAnswer}" (${q.isCorrect ? "Correct \u2713" : "Incorrect \u2717"})
`;
        } else if ((t.type === "standard_notes" || t.type === "notes") && (t.data?.notes || t.notesData)) {
          const notes = t.data?.notes || t.notesData;
          appContextDirective += `
>>> TARGETED USER FORMULA NOTES LOOKUP (ON-DEMAND RESOLUTION) <<<
`;
          notes.forEach((note, idx) => {
            appContextDirective += `- Note ${idx + 1} [Tag: ${note.tag}] "${note.title}": ${note.content}
`;
          });
        } else if (t.type === "report" && t.reportData) {
          const r = t.reportData;
          appContextDirective += `
>>> TARGETED TEST REPORT DIAGNOSTIC (ON-DEMAND RESOLUTION) <<<
`;
          appContextDirective += `Report for "${r.testTitle}" (${r.scoreText}, ${r.accuracy}%, ${r.date}):
`;
          if (Array.isArray(r.weakTopics) && r.weakTopics.length > 0) {
            r.weakTopics.forEach((wt) => {
              appContextDirective += `- Topic "${wt.topic}" (${wt.accuracy}% accuracy, missed Qs: ${wt.missedQuestions.join(", ") || "none"}):
`;
            });
          }
        }
      }
    }
    const systemInstructionText = `${codeExecutionDirective}
${imageGenerationDirective}
${tableDesignDirective}
${interactiveWidgetDirective}
${baseInstruction}
${formattingEnhancements}
${testActionProtocol}
${appActionProtocol}
${stagedQuestionsContext}
${testLibraryContext}
${appContextDirective}
${targetedEditDirective}

Formatting Mandate:
- Standard LaTeX math delimiters: use $...$ for inline formulas, $$...$$ for standalone display equations.
- Markdown code blocks for programming snippets (\`\`\`python, \`\`\`latex, \`\`\`ts).
- For general questions, be direct, friendly, and helpful.
- When generating tests, quizzes, or step-by-step problem sets based on cumulative session documents and history:
  1. DO NOT produce short, incomplete chunks or omit questions. Output EVERY single requested question.
  2. Synthesize all key mathematical problems, equations, and questions from the uploaded files (PDFs, images) and previous conversation turns.
  3. Format each question with full 4-choice options (for MCQ) or exact numerical value, and provide exhaustive, step-by-step mathematical proofs in LaTeX ($...$).
  4. Always output the full test in the structured \`\`\`test-action block format.`;
    const safeMessages = Array.isArray(messages) ? messages.slice(-14) : [];
    const contents = safeMessages.map((m) => {
      const msgRole = m.role === "assistant" || m.role === "model" ? "model" : "user";
      const parts = [];
      if (Array.isArray(m.attachments) && m.attachments.length > 0) {
        const safeAttachments = m.attachments.slice(0, 10);
        for (const att of safeAttachments) {
          if (!att || !att.data) continue;
          const mime = (att.mimeType || "application/octet-stream").toLowerCase();
          const cleanBase64 = typeof att.data === "string" ? att.data.replace(/^data:[^;]+;base64,/, "") : "";
          if (mime.startsWith("image/") || mime === "application/pdf") {
            parts.push({
              inlineData: {
                mimeType: mime,
                data: cleanBase64
              }
            });
          } else {
            try {
              let decodedText = "";
              if (cleanBase64) {
                decodedText = Buffer.from(cleanBase64, "base64").toString("utf-8");
              } else if (typeof att.data === "string") {
                decodedText = att.data;
              }
              if (decodedText) {
                const truncatedText = decodedText.length > 1e5 ? decodedText.slice(0, 1e5) + "\n...[truncated]" : decodedText;
                parts.push({
                  text: `[Attached Document: ${att.name || "file"}]
\`\`\`${att.name?.split(".").pop() || ""}
${truncatedText}
\`\`\``
                });
              }
            } catch {
              parts.push({
                inlineData: {
                  mimeType: mime,
                  data: cleanBase64
                }
              });
            }
          }
        }
      }
      const textContent = m.content || m.text || "";
      if (textContent || parts.length === 0) {
        parts.push({ text: textContent || (parts.length > 0 ? "Please analyze the attached files and provide a comprehensive, step-by-step solution." : "Hello!") });
      }
      return {
        role: msgRole,
        parts
      };
    });
    if (Array.isArray(sessionDocuments) && sessionDocuments.length > 0) {
      const firstUserTurn = contents.find((c) => c.role === "user");
      if (firstUserTurn && Array.isArray(firstUserTurn.parts)) {
        for (const doc of sessionDocuments.slice(0, 10)) {
          if (!doc || !doc.data) continue;
          const mime = (doc.mimeType || "application/octet-stream").toLowerCase();
          const cleanBase64 = typeof doc.data === "string" ? doc.data.replace(/^data:[^;]+;base64,/, "") : "";
          const alreadyIncluded = firstUserTurn.parts.some(
            (p) => p.inlineData && p.inlineData.data === cleanBase64 || p.text && p.text.includes(doc.name)
          );
          if (!alreadyIncluded) {
            if (mime.startsWith("image/") || mime === "application/pdf") {
              firstUserTurn.parts.unshift({
                inlineData: {
                  mimeType: mime,
                  data: cleanBase64
                }
              });
            } else if (typeof doc.data === "string") {
              let decoded = doc.data;
              try {
                if (cleanBase64 && !doc.data.includes("\n")) {
                  decoded = Buffer.from(cleanBase64, "base64").toString("utf-8");
                }
              } catch {
              }
              firstUserTurn.parts.unshift({
                text: `[Cumulative Session File: ${doc.name || "document"} (${mime})]:
${decoded.slice(0, 5e4)}`
              });
            }
          }
        }
      }
    }
    if (contents.length === 0) {
      contents.push({ role: "user", parts: [{ text: "Hello! How can you help me today?" }] });
    } else if (contents[contents.length - 1].role === "model") {
      contents.push({ role: "user", parts: [{ text: "Please proceed with the requested improvements." }] });
    }
    const candidateModels = [
      selectedModel,
      "gemini-flash-lite-latest",
      "gemini-3.1-flash-lite",
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-flash-latest",
      "gemini-3.7-flash",
      "gemini-3.1-pro-preview"
    ];
    const uniqueCandidates = Array.from(new Set(candidateModels));
    console.log("[CHATBOT] Priority models to attempt:", uniqueCandidates);
    const modelConfig = {
      systemInstruction: {
        parts: [{ text: systemInstructionText }]
      },
      temperature: Math.max(0.1, Math.min(temperature, 1)),
      maxOutputTokens: 8192
    };
    if (needsCodeExecution) {
      modelConfig.tools = [{ codeExecution: {} }];
    }
    let lastError = null;
    for (const m of uniqueCandidates) {
      try {
        console.log(`[CHATBOT] Invoking ${m}`);
        const currentConfig = { ...modelConfig };
        if (m === "gemini-3.1-flash-lite" || m === "gemini-flash-lite-latest" || m === "gemini-3.5-flash-lite") {
          currentConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        } else if (effectiveRole === "complex_researcher" || latestTextLower.includes("/reasoning") || latestTextLower.includes("@thinking")) {
          currentConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.HIGH };
        } else {
          currentConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }
        let response = null;
        try {
          response = await withTimeout(
            ai.models.generateContent({
              model: m,
              contents,
              config: currentConfig
            }),
            25e3,
            `Timeout calling ${m}`
          );
        } catch (modelCallErr) {
          if (currentConfig.tools) {
            try {
              const noToolsConfig = { ...currentConfig };
              delete noToolsConfig.tools;
              response = await withTimeout(
                ai.models.generateContent({
                  model: m,
                  contents,
                  config: noToolsConfig
                }),
                2e4,
                `Timeout calling ${m} without tools`
              );
            } catch {
              throw modelCallErr;
            }
          } else {
            throw modelCallErr;
          }
        }
        const rawParts = response?.candidates?.[0]?.content?.parts || [];
        const parsedParts = [];
        const executableCodeList = [];
        const codeExecutionResults = [];
        const generatedImages = [];
        let accumulatedText = "";
        for (const part of rawParts) {
          if (part.text) {
            accumulatedText += (accumulatedText ? "\n\n" : "") + part.text;
            parsedParts.push({ type: "text", text: part.text });
          }
          const execCode = part.executableCode || part.executable_code;
          if (execCode) {
            const codeItem = {
              language: execCode.language || "PYTHON",
              code: execCode.code || ""
            };
            executableCodeList.push(codeItem);
            parsedParts.push({ type: "executable_code", ...codeItem });
          }
          const execRes = part.codeExecutionResult || part.code_execution_result;
          if (execRes) {
            const resItem = {
              outcome: execRes.outcome || "OUTCOME_OK",
              output: execRes.output || ""
            };
            codeExecutionResults.push(resItem);
            parsedParts.push({ type: "code_execution_result", ...resItem });
          }
          const inline = part.inlineData || part.inline_data;
          if (inline && inline.data) {
            const mime = inline.mimeType || inline.mime_type || "image/png";
            const dataUri = `data:${mime};base64,${inline.data}`;
            generatedImages.push(dataUri);
            parsedParts.push({ type: "inline_data", mimeType: mime, dataUri });
          }
        }
        if (!accumulatedText && response?.text) {
          accumulatedText = response.text;
          if (parsedParts.length === 0) {
            parsedParts.push({ type: "text", text: response.text });
          }
        }
        const requestedVisual = isImageGenerationRequest || needsCodeExecution && !executableCodeList.some((c) => c.code.includes("plt.show")) || isMathPlotIntent && generatedImages.length === 0;
        if ((isImageGenerationRequest || requestedVisual) && generatedImages.length === 0) {
          try {
            const { prompt: targetVisualPrompt, aspectRatio, style } = parseVisualPromptAndOptions(latestUserMsg);
            const aiImg = await generateImageVisualUrl(ai, targetVisualPrompt, { aspectRatio, style });
            if (aiImg) {
              generatedImages.push(aiImg);
              parsedParts.push({ type: "ai_generated_image", dataUri: aiImg, prompt: targetVisualPrompt });
            }
          } catch (imgErr) {
            console.log("AI Image generation caught:", imgErr);
          }
        }
        if (accumulatedText || executableCodeList.length > 0 || generatedImages.length > 0) {
          const usedFallback = m !== selectedModel;
          console.log(`[CHATBOT] Successfully completed generation with model: ${m}${usedFallback ? ` (fallback from ${selectedModel})` : ""}`);
          const { prompt: cleanPromptStr } = parseVisualPromptAndOptions(latestUserMsg);
          return res.json({
            reply: accumulatedText || `Here is the visual artwork for "${cleanPromptStr}".`,
            text: accumulatedText || `Here is the visual artwork for "${cleanPromptStr}".`,
            parts: parsedParts,
            executableCode: executableCodeList,
            codeExecutionResults,
            generatedImages,
            isAiGeneratedImage: isImageGenerationRequest,
            imagePrompt: isImageGenerationRequest ? cleanPromptStr : void 0,
            modelUsed: m,
            isNotice: usedFallback,
            noticeMessage: usedFallback ? `Resilient fallback: response completed using ${m}.` : void 0,
            role: effectiveRole,
            timestamp: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      } catch (err) {
        lastError = err;
        const rawStatus = err?.status || err?.code || err?.error && err.error.code || 0;
        console.log(`[CHATBOT] Model ${m} unavailable (${rawStatus || err?.message || "error"}), immediately trying next candidate...`);
        continue;
      }
    }
    throw lastError || new Error("Unable to generate chat response with Gemini models");
  } catch (err) {
    console.log("[CHATBOT] Fallback generation handler active.");
    const lastUserMsg = Array.isArray(messages) && messages.length > 0 ? messages[messages.length - 1]?.content || messages[messages.length - 1]?.text || "" : "";
    const lowerLastMsg = lastUserMsg.toLowerCase();
    if (isImageGenerationRequest || /^\s*\/image\b/i.test(lastUserMsg) || lowerLastMsg.includes("visual image")) {
      try {
        const aiClient = getAiClient();
        const { prompt: targetVisualPrompt, aspectRatio, style } = parseVisualPromptAndOptions(lastUserMsg);
        const aiImg = await generateImageVisualUrl(aiClient, targetVisualPrompt, { aspectRatio, style });
        if (aiImg) {
          return res.json({
            reply: `Here is the visual image for **${targetVisualPrompt}**.`,
            text: `Here is the visual image for **${targetVisualPrompt}**.`,
            generatedImages: [aiImg],
            parts: [{ type: "ai_generated_image", dataUri: aiImg, prompt: targetVisualPrompt }],
            isAiGeneratedImage: true,
            imagePrompt: targetVisualPrompt,
            modelUsed: `${selectedModel} (resilient visual engine)`,
            isNotice: false,
            role: effectiveRole,
            timestamp: (/* @__PURE__ */ new Date()).toISOString()
          });
        }
      } catch (imgErr) {
        console.log("Fallback image generation notice:", imgErr);
      }
    }
    const errMessage = String(err?.message || "");
    const errStatus = Number(err?.status || err?.code || err?.statusCode || 0);
    const isQuotaLimit = errStatus === 429 || errMessage.includes("429") || errMessage.toLowerCase().includes("quota") || errMessage.toLowerCase().includes("resource_exhausted") || errMessage.toLowerCase().includes("rate");
    const isOverloaded = errStatus === 503 || errStatus === 500 || errMessage.includes("503") || errMessage.toLowerCase().includes("overloaded") || errMessage.toLowerCase().includes("unavailable") || errMessage.toLowerCase().includes("high demand");
    const diagnosedErrorType = isQuotaLimit ? "quota_limit" : isOverloaded ? "overloaded" : "service_busy";
    let fallbackText = "";
    const isTestCreationOrUpdate = /(create|make|generate|build|new|update|edit|modify|add\s*question|change|revise)\s*(a\s*)?(test|quiz|exam)/i.test(lowerLastMsg) || /^(update|edit|modify)\s*(test\s*\d+|[a-z0-9_\-]+)/i.test(lowerLastMsg.trim());
    if (isTestCreationOrUpdate) {
      let targetTest = null;
      const testNumMatch = lowerLastMsg.match(/test\s*(\d+)/i);
      if (Array.isArray(testLibrary) && testLibrary.length > 0) {
        if (testNumMatch) {
          const index = parseInt(testNumMatch[1], 10) - 1;
          if (index >= 0 && index < testLibrary.length) {
            targetTest = testLibrary[index];
          }
        }
        if (!targetTest) {
          targetTest = testLibrary.find((t) => {
            const tTitle = (t.title || "").toLowerCase();
            const tTopic = (t.topic || "").toLowerCase();
            return lowerLastMsg.includes(tTitle) || lowerLastMsg.includes(tTopic) || t.id && lowerLastMsg.includes(t.id);
          }) || testLibrary[0];
        }
      }
      const isUpdate = lowerLastMsg.includes("update") || lowerLastMsg.includes("edit") || lowerLastMsg.includes("modify") || lowerLastMsg.includes("add question") || !!targetTest;
      const testId = targetTest ? targetTest.id : `test_${Date.now()}`;
      const topic = targetTest?.topic || (lowerLastMsg.includes("calculus") ? "Calculus" : lowerLastMsg.includes("algebra") ? "Linear Algebra" : lowerLastMsg.includes("physics") ? "Physics" : "Mathematics");
      const title = targetTest ? targetTest.title : `${topic} Mastery Assessment`;
      const existingQuestions = Array.isArray(targetTest?.questions) ? [...targetTest.questions] : [];
      const updatedQuestions = existingQuestions.length > 0 ? existingQuestions : [
        {
          id: "q_1",
          text: `Evaluate the fundamental derivative: $$\\frac{d}{dx} \\left[ e^{2x} \\cos(3x) \\right]$$`,
          type: "mcq",
          options: [
            `$e^{2x}(2\\cos(3x) - 3\\sin(3x))$`,
            `$e^{2x}(3\\cos(3x) + 2\\sin(3x))$`,
            `$-6e^{2x}\\sin(3x)$`,
            `$2e^{2x}\\cos(3x)$`
          ],
          correctAnswer: `$e^{2x}(2\\cos(3x) - 3\\sin(3x))$`,
          explanation: `Apply the Product Rule $(uv)' = u'v + uv'$. Here $u = e^{2x} \\implies u' = 2e^{2x}$ and $v = \\cos(3x) \\implies v' = -3\\sin(3x)$. Combining yields $e^{2x}(2\\cos(3x) - 3\\sin(3x))$.`
        },
        {
          id: "q_2",
          text: `Calculate the definite integral: $$\\int_0^{\\pi/2} \\sin^2(x) \\, dx$$`,
          type: "mcq",
          options: [
            `$\\frac{\\pi}{4}$`,
            `$\\frac{\\pi}{2}$`,
            `$1$`,
            `$\\frac{1}{2}$`
          ],
          correctAnswer: `$\\frac{\\pi}{4}$`,
          explanation: `Using the half-angle formula $\\sin^2(x) = \\frac{1 - \\cos(2x)}{2}$, we integrate: $\\int_0^{\\pi/2} \\frac{1-\\cos(2x)}{2} dx = \\left[ \\frac{x}{2} - \\frac{\\sin(2x)}{4} \\right]_0^{\\pi/2} = \\frac{\\pi}{4} - 0 = \\frac{\\pi}{4}$.`
        },
        {
          id: "q_3",
          text: `Find the determinant of the matrix $A = \\begin{pmatrix} 3 & 2 \\\\ 1 & 4 \\end{pmatrix}$.`,
          type: "numerical",
          correctAnswer: `10`,
          explanation: `For a $2 \\times 2$ matrix $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$, the determinant is $\\det(A) = ad - bc = (3)(4) - (2)(1) = 12 - 2 = 10$.`
        }
      ];
      const testActionJson = {
        action: isUpdate ? "UPDATE_TEST" : "CREATE_TEST",
        summary: isUpdate ? `Updated "${title}" with reinforced question parameters, solutions, and LaTeX proofs.` : `Created a new ${topic} test with ${updatedQuestions.length} rigorous questions and detailed solutions.`,
        test: {
          id: testId,
          title,
          topic,
          difficulty: targetTest?.difficulty || "Medium",
          timeLimitMinutes: targetTest?.timeLimitMinutes || 15,
          passingScorePercentage: targetTest?.passingScorePercentage || 70,
          description: targetTest?.description || `Comprehensive exam on ${topic} fundamentals with complete LaTeX derivations.`,
          questions: updatedQuestions
        }
      };
      fallbackText = `### \u{1F3AF} Test ${isUpdate ? "Update" : "Creation"} Prepared: **${title}**

I have prepared the ${isUpdate ? "updates" : "questions"} for **${title}** (${topic}). You can inspect the question preview and save it to your library below:

\`\`\`test-action
${JSON.stringify(testActionJson, null, 2)}
\`\`\``;
    } else if (lowerLastMsg.includes("how many test") || lowerLastMsg.includes("test count") || lowerLastMsg.includes("total test") || lowerLastMsg.includes("how many mock")) {
      const count = Array.isArray(testLibrary) ? testLibrary.length : 0;
      const testListSummary = Array.isArray(testLibrary) && testLibrary.length > 0 ? testLibrary.map((t, i) => `**${i + 1}. ${t.title}** (${t.topic || "General Math"} \u2014 ${t.questions?.length || 0} Questions, ${t.difficulty || "Medium"})`).join("\n") : "*(No tests found in your library yet)*";
      fallbackText = `### \u{1F4DA} Test Library Status

You currently have **${count} test${count === 1 ? "" : "s"}** in your live app library:

${testListSummary}

Feel free to ask me to discuss or review questions from any of these tests!`;
    } else if (lowerLastMsg.includes("discuss question") || lowerLastMsg.includes("explain question") || lowerLastMsg.includes("review test") || lowerLastMsg.includes("question of")) {
      let matchedTest = null;
      if (Array.isArray(testLibrary)) {
        matchedTest = testLibrary.find((t) => {
          const tTitle = (t.title || "").toLowerCase();
          const tTopic = (t.topic || "").toLowerCase();
          return lowerLastMsg.includes(tTitle) || lowerLastMsg.includes(tTopic) || t.id && lowerLastMsg.includes(t.id);
        }) || testLibrary[0];
      }
      if (matchedTest && Array.isArray(matchedTest.questions) && matchedTest.questions.length > 0) {
        fallbackText = `### \u{1F4D0} Discussion: ${matchedTest.title}

Here is the detailed question breakdown from **${matchedTest.title}** (${matchedTest.topic}):

`;
        matchedTest.questions.slice(0, 3).forEach((q, qIdx) => {
          const opts = Array.isArray(q.options) && q.options.length > 0 ? q.options.map((opt, oI) => `**(${String.fromCharCode(65 + oI)})** ${opt}`).join("  |  ") : "";
          fallbackText += `#### Question ${qIdx + 1}: 
${q.text}

${opts ? `**Options:** ${opts}

` : ""}**Correct Answer:** \`${q.correctAnswer}\`

**Step-by-Step Derivation:**
${q.explanation || "Apply standard formulas and boundary conditions."}

---
`;
        });
      } else {
        fallbackText = `### \u{1F4D0} Mathematical Problem Analysis

**Concept Breakdown:**
Let's analyze the mathematical formulation step-by-step:

1. **Formula & Identity Setup**:
   $$\\int f(x) \\, dx = F(x) + C \\quad \\text{and} \\quad \\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$$
2. **Derivation**:
   Substitute test values and apply boundary rules.
3. **Result Verification**:
   Confirm dimensional consistency and trace properties.`;
      }
    } else {
      fallbackText = `### \u{1F4D0} Gemini STEM Tutor Guidance

**Mathematical Analysis:**

1. **Fundamental Principle**:
   $$\\lim_{x \\to a} f(x) = L \\iff \\forall \\epsilon > 0, \\exists \\delta > 0 \\text{ s.t. } 0 < |x - a| < \\delta \\implies |f(x) - L| < \\epsilon$$
2. **Application Steps**:
   - Check domain constraints and identify critical points.
   - Substitute boundary equations to verify analytical consistency.

*Tip: You can select a different Gemini model from the header or click Retry to generate an alternative variation.*`;
    }
    return res.json({
      reply: fallbackText,
      text: fallbackText,
      modelUsed: `${selectedModel} (resilient fallback)`,
      isNotice: true,
      noticeType: diagnosedErrorType,
      noticeMessage: isQuotaLimit ? "Gemini API free-tier rate limit was reached on the primary model; response synthesized seamlessly." : isOverloaded ? "Google AI service is experiencing high temporary traffic." : void 0,
      role: effectiveRole,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
});
var chatbot_default = router5;

// server/routes/ai/image.ts
import { Router as Router6 } from "express";
var router6 = Router6();
router6.post("/generate-image", async (req, res) => {
  try {
    const { prompt, aspectRatio = "1:1", style = "", seed } = req.body;
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Missing or invalid prompt" });
    }
    const ai = getAiClient();
    const imageUrl = await generateImageVisualUrl(ai, prompt, { aspectRatio, style, seed });
    return res.json({
      imageUrl,
      prompt,
      aspectRatio,
      style,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  } catch (err) {
    console.error("Error generating image via /api/ai/image/generate-image:", err);
    return res.status(500).json({ error: err.message || "Failed to generate image" });
  }
});
var image_default = router6;

// server/routes/ai/test.ts
import { Router as Router7 } from "express";

// src/server/testStudioAiServices.ts
import { GoogleGenAI as GoogleGenAI2 } from "@google/genai";

// src/lib/dynamicMathEngine/formulaEvaluator.ts
function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}
function lcm(a, b) {
  if (a === 0 || b === 0) return 0;
  return Math.abs(Math.round(a * b / gcd(a, b)));
}
function formatFraction(numerator, denominator) {
  if (denominator === 0) return "Undefined";
  const num = Math.round(numerator);
  const den = Math.round(denominator);
  if (num === 0) return "0";
  if (den === 0) return "Undefined";
  const sign = num < 0 !== den < 0 ? "-" : "";
  const absNum = Math.abs(num);
  const absDen = Math.abs(den);
  const g = gcd(absNum, absDen);
  const redNum = absNum / g;
  const redDen = absDen / g;
  if (redDen === 1) {
    return `${sign}${redNum}`;
  }
  return `${sign}${redNum}/${redDen}`;
}
function tokenize(expr) {
  const tokens = [];
  let i = 0;
  const len = expr.length;
  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "LPAREN", value: "(" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "RPAREN", value: ")" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ type: "COMMA", value: "," });
      i++;
      continue;
    }
    if (ch === "?") {
      tokens.push({ type: "QUESTION", value: "?" });
      i++;
      continue;
    }
    if (ch === ":") {
      tokens.push({ type: "COLON", value: ":" });
      i++;
      continue;
    }
    if (/[0-9]/.test(ch) || ch === "." && i + 1 < len && /[0-9]/.test(expr[i + 1])) {
      let numStr = "";
      while (i < len && /[0-9.]/.test(expr[i])) {
        numStr += expr[i];
        i++;
      }
      tokens.push({ type: "NUMBER", value: numStr });
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let strVal = "";
      i++;
      while (i < len && expr[i] !== quote) {
        strVal += expr[i];
        i++;
      }
      i++;
      tokens.push({ type: "STRING", value: strVal });
      continue;
    }
    const twoChars = expr.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||"].includes(twoChars)) {
      tokens.push({ type: "OPERATOR", value: twoChars });
      i += 2;
      continue;
    }
    if (["+", "-", "*", "/", "%", "^", "<", ">", "!"].includes(ch)) {
      tokens.push({ type: "OPERATOR", value: ch });
      i++;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = "";
      while (i < len && /[a-zA-Z0-9_]/.test(expr[i])) {
        ident += expr[i];
        i++;
      }
      tokens.push({ type: "IDENT", value: ident });
      continue;
    }
    i++;
  }
  return tokens;
}
var Parser = class {
  constructor(tokens, scope) {
    this.pos = 0;
    this.tokens = tokens;
    this.scope = scope;
  }
  peek() {
    return this.tokens[this.pos];
  }
  next() {
    return this.tokens[this.pos++];
  }
  parse() {
    if (this.tokens.length === 0) return 0;
    return this.parseTernary();
  }
  parseTernary() {
    const cond = this.parseLogicalOr();
    if (this.peek()?.type === "QUESTION") {
      this.next();
      const trueVal = this.parseTernary();
      if (this.peek()?.type === "COLON") {
        this.next();
        const falseVal = this.parseTernary();
        return cond ? trueVal : falseVal;
      }
      return trueVal;
    }
    return cond;
  }
  parseLogicalOr() {
    let left = this.parseLogicalAnd();
    while (this.peek()?.value === "||") {
      this.next();
      const right = this.parseLogicalAnd();
      left = left || right;
    }
    return left;
  }
  parseLogicalAnd() {
    let left = this.parseComparison();
    while (this.peek()?.value === "&&") {
      this.next();
      const right = this.parseComparison();
      left = left && right;
    }
    return left;
  }
  parseComparison() {
    let left = this.parseAdditive();
    const op = this.peek();
    if (op && ["==", "!=", "<", "<=", ">", ">="].includes(op.value)) {
      this.next();
      const right = this.parseAdditive();
      switch (op.value) {
        case "==":
          return left == right;
        case "!=":
          return left != right;
        case "<":
          return Number(left) < Number(right);
        case "<=":
          return Number(left) <= Number(right);
        case ">":
          return Number(left) > Number(right);
        case ">=":
          return Number(left) >= Number(right);
      }
    }
    return left;
  }
  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.peek() && ["+", "-"].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseMultiplicative();
      if (op === "+") {
        if (typeof left === "string" || typeof right === "string") {
          left = String(left) + String(right);
        } else {
          left = Number(left) + Number(right);
        }
      } else {
        left = Number(left) - Number(right);
      }
    }
    return left;
  }
  parseMultiplicative() {
    let left = this.parseExponent();
    while (this.peek() && ["*", "/", "%"].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseExponent();
      if (op === "*") left = Number(left) * Number(right);
      else if (op === "/") left = Number(right) !== 0 ? Number(left) / Number(right) : 0;
      else if (op === "%") left = Number(left) % Number(right);
    }
    return left;
  }
  parseExponent() {
    let left = this.parseUnary();
    while (this.peek()?.value === "^") {
      this.next();
      const right = this.parseUnary();
      left = Math.pow(Number(left), Number(right));
    }
    return left;
  }
  parseUnary() {
    if (this.peek()?.value === "-") {
      this.next();
      return -Number(this.parseUnary());
    }
    if (this.peek()?.value === "+") {
      this.next();
      return Number(this.parseUnary());
    }
    if (this.peek()?.value === "!") {
      this.next();
      return !this.parseUnary();
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.peek();
    if (!token) return 0;
    if (token.type === "NUMBER") {
      this.next();
      return parseFloat(token.value);
    }
    if (token.type === "STRING") {
      this.next();
      return token.value;
    }
    if (token.type === "LPAREN") {
      this.next();
      const val = this.parseTernary();
      if (this.peek()?.type === "RPAREN") {
        this.next();
      }
      return val;
    }
    if (token.type === "IDENT") {
      const ident = this.next().value;
      if (this.peek()?.type === "LPAREN") {
        this.next();
        const args = [];
        if (this.peek()?.type !== "RPAREN") {
          args.push(this.parseTernary());
          while (this.peek()?.type === "COMMA") {
            this.next();
            args.push(this.parseTernary());
          }
        }
        if (this.peek()?.type === "RPAREN") {
          this.next();
        }
        return this.callFunction(ident, args);
      }
      if (ident === "true") return true;
      if (ident === "false") return false;
      if (this.scope[ident] !== void 0) {
        return this.scope[ident];
      }
      const lower = ident.toLowerCase();
      for (const [k, v] of Object.entries(this.scope)) {
        if (k.toLowerCase() === lower) return v;
      }
      if (lower === "pi") return 22 / 7;
      if (lower === "e") return Math.E;
      return ident;
    }
    this.next();
    return 0;
  }
  callFunction(name, args) {
    const fn = name.toLowerCase();
    switch (fn) {
      case "fraction":
      case "frac":
        return formatFraction(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case "gcd":
        return gcd(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case "lcm":
        return lcm(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case "sqrt":
        return Math.sqrt(Math.max(0, Number(args[0] ?? 0)));
      case "cbrt":
        return Math.cbrt(Number(args[0] ?? 0));
      case "pow":
        return Math.pow(Number(args[0] ?? 0), Number(args[1] ?? 1));
      case "mod": {
        const b = Number(args[1] ?? 1);
        return b !== 0 ? Number(args[0] ?? 0) % b : 0;
      }
      case "abs":
        return Math.abs(Number(args[0] ?? 0));
      case "sign":
        return Math.sign(Number(args[0] ?? 0));
      case "hypot":
        return Math.hypot(...args.map(Number));
      case "round": {
        const decimals = args[1] !== void 0 ? Number(args[1]) : 0;
        const factor = Math.pow(10, decimals);
        return Math.round(Number(args[0] ?? 0) * factor) / factor;
      }
      case "floor":
        return Math.floor(Number(args[0] ?? 0));
      case "ceil":
        return Math.ceil(Number(args[0] ?? 0));
      case "min":
        return Math.min(...args.map(Number));
      case "max":
        return Math.max(...args.map(Number));
      case "factorial":
      case "fact":
        return computeFactorial(Number(args[0] ?? 0));
      case "ncr":
      case "c":
        return computeNCr(Number(args[0] ?? 0), Number(args[1] ?? 0));
      case "npr":
      case "p":
        return computeNPr(Number(args[0] ?? 0), Number(args[1] ?? 0));
      case "ln":
      case "log": {
        const x = Number(args[0] ?? 1);
        return x > 0 ? Math.log(x) : 0;
      }
      case "log10": {
        const x = Number(args[0] ?? 1);
        return x > 0 ? Math.log10(x) : 0;
      }
      case "exp":
        return Math.exp(Number(args[0] ?? 0));
      // Degree-mode trig by default (matching school/board/JEE angle inputs like 30, 45, 60)
      case "sin":
      case "sind":
        return cleanTrig(Math.sin(Number(args[0] ?? 0) * Math.PI / 180));
      case "cos":
      case "cosd":
        return cleanTrig(Math.cos(Number(args[0] ?? 0) * Math.PI / 180));
      case "tan":
      case "tand": {
        const rad = Number(args[0] ?? 0) * Math.PI / 180;
        if (Math.abs(Math.cos(rad)) < 1e-12) return "Undefined";
        return cleanTrig(Math.tan(rad));
      }
      // Explicit radian-mode trig
      case "sinr":
        return cleanTrig(Math.sin(Number(args[0] ?? 0)));
      case "cosr":
        return cleanTrig(Math.cos(Number(args[0] ?? 0)));
      case "tanr": {
        const rad = Number(args[0] ?? 0);
        if (Math.abs(Math.cos(rad)) < 1e-12) return "Undefined";
        return cleanTrig(Math.tan(rad));
      }
      default:
        return args[0] ?? 0;
    }
  }
};
function computeFactorial(n) {
  const intN = Math.floor(n);
  if (intN < 0 || intN > 20) return NaN;
  let res = 1;
  for (let i = 2; i <= intN; i++) res *= i;
  return res;
}
function computeNPr(n, r) {
  const intN = Math.floor(n);
  const intR = Math.floor(r);
  if (intN < 0 || intR < 0 || intR > intN || intN > 170) return 0;
  let res = 1;
  for (let i = 0; i < intR; i++) res *= intN - i;
  return res;
}
function computeNCr(n, r) {
  const intN = Math.floor(n);
  let intR = Math.floor(r);
  if (intN < 0 || intR < 0 || intR > intN || intN > 170) return 0;
  if (intR > intN - intR) intR = intN - intR;
  let res = 1;
  for (let i = 1; i <= intR; i++) {
    res = res * (intN - intR + i) / i;
  }
  return Math.round(res);
}
function cleanTrig(val) {
  const rounded = parseFloat(val.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
}
function evaluateFormula(expr, scope = {}) {
  if (!expr || !expr.trim()) return 0;
  const cleanExpr = expr.trim();
  if (/^-?\d+(\.\d+)?$/.test(cleanExpr)) {
    return parseFloat(cleanExpr);
  }
  try {
    const tokens = tokenize(cleanExpr);
    const parser = new Parser(tokens, scope);
    const result = parser.parse();
    if (typeof result === "number" && !Number.isInteger(result)) {
      return parseFloat(result.toFixed(4));
    }
    return result;
  } catch (err) {
    console.warn(`Formula evaluation error on '${expr}':`, err);
    return 0;
  }
}

// src/lib/dynamicMathEngine/variableRangeParser.ts
var INLINE_VAR_DEF_REGEX = /\{(#?)([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*[:=]\s*|\s+(?=in\s*\[))([^}]+)\}|\[(#?)([a-zA-Z_][a-zA-Z0-9_]*)\s*[:=]\s*([^\]]+)\]/g;
function extractInlineVarDefMatches(content) {
  const results = [];
  if (!content || typeof content !== "string") return results;
  INLINE_VAR_DEF_REGEX.lastIndex = 0;
  let m;
  while ((m = INLINE_VAR_DEF_REGEX.exec(content)) !== null) {
    const isBrace = m[2] !== void 0;
    results.push({
      fullMatch: m[0],
      silent: isBrace ? m[1] || "" : m[4] || "",
      key: (isBrace ? m[2] : m[5]).trim(),
      valStr: (isBrace ? m[3] : m[6]).trim()
    });
  }
  return results;
}
var NUMERIC_LITERAL_REGEX = /^-?\d+(?:\.\d+)?$/;
function resolveBoundValue(boundExpr, scope) {
  const trimmed = boundExpr.trim().replace(/^\((.*)\)$/, "$1").trim();
  if (NUMERIC_LITERAL_REGEX.test(trimmed)) {
    return { value: parseFloat(trimmed), isLiteral: true };
  }
  if (!scope) {
    return { isLiteral: false };
  }
  const idents = trimmed.replace(/(['"]).*?\1/g, " ").match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
  const builtins = /* @__PURE__ */ new Set(["pi", "e", "sqrt", "cbrt", "pow", "abs", "round", "floor", "ceil", "min", "max", "gcd", "lcm"]);
  for (const id of idents) {
    if (builtins.has(id.toLowerCase())) continue;
    const found = scope[id] !== void 0 || Object.keys(scope).some((k) => k.toLowerCase() === id.toLowerCase());
    if (!found) return { isLiteral: false };
  }
  const val = evaluateFormula(trimmed, scope);
  if (typeof val === "number" && Number.isFinite(val)) {
    return { value: val, isLiteral: false };
  }
  return { isLiteral: false };
}
function stripDifficultyTier(rawDef, difficulty) {
  const trimmed = rawDef.trim();
  const tierMatch = trimmed.match(/^\[(easy|medium|average|tough|hard)\]\s*(.*)$/i);
  if (!tierMatch) return trimmed;
  if (!difficulty) return tierMatch[2].trim();
  const tier = tierMatch[1].toLowerCase();
  const rest = tierMatch[2].trim();
  const currentTier = difficulty.toLowerCase();
  const isMatch = tier === currentTier || tier === "average" && currentTier === "medium" || tier === "hard" && currentTier === "tough";
  return isMatch ? rest : trimmed;
}
function parseSetItems(rawList) {
  return rawList.split(/[,|]/).map((s) => s.trim().replace(/^['"]|['"]$/g, "")).filter((s) => s.length > 0).map((item) => {
    const asNum = parseFloat(item);
    return !isNaN(asNum) && String(asNum) === item ? asNum : item;
  });
}
function parseRangeSpec(rawDef, difficulty, scope) {
  if (!rawDef || typeof rawDef !== "string") return null;
  let def = stripDifficultyTier(rawDef, difficulty);
  if (!def) return null;
  const inSetMatch = def.match(/^in\s*\[(.*)\]$/i);
  if (inSetMatch) {
    const items = parseSetItems(inSetMatch[1]);
    return items.length > 0 ? { kind: "set", items } : null;
  }
  const bracketListMatch = def.match(/^\[(.*)\]$/);
  if (bracketListMatch && (bracketListMatch[1].includes(",") || bracketListMatch[1].includes("|"))) {
    const items = parseSetItems(bracketListMatch[1]);
    return items.length > 0 ? { kind: "set", items } : null;
  }
  if (def.includes("|") && !def.includes("||")) {
    const items = def.split("|").map((s) => s.trim().replace(/^['"]|['"]$/g, "")).filter((s) => s.length > 0).map((item) => {
      const asNum = parseFloat(item);
      return !isNaN(asNum) && String(asNum) === item ? asNum : item;
    });
    if (items.length >= 2) return { kind: "set", items };
  }
  if (def.includes(",") && !def.includes("(") && !def.includes("..") && !/\bto\b/i.test(def)) {
    const items = parseSetItems(def);
    if (items.length >= 2) return { kind: "set", items };
  }
  const fnRangeMatch = def.match(/^(?:range|rand|random)\s*\(\s*(.+)\s*\)$/i);
  if (fnRangeMatch) {
    const parts = fnRangeMatch[1].split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      def = parts.length >= 3 ? `${parts[0]}..${parts[1]} step ${parts[2]}` : `${parts[0]}..${parts[1]}`;
    }
  }
  let filter;
  let multipleOf;
  let hadBetween = false;
  const leadPrimeMatch = def.match(/^prime\s+(.+)$/i);
  if (leadPrimeMatch) {
    filter = "prime";
    def = leadPrimeMatch[1].trim();
  }
  if (/^from\s+/i.test(def)) {
    def = def.replace(/^from\s+/i, "").trim();
  } else if (/^between\s+/i.test(def)) {
    hadBetween = true;
    def = def.replace(/^between\s+/i, "").trim();
  }
  const trailingFilterMatch = def.match(/\s+(even|odd|prime)$/i);
  if (trailingFilterMatch) {
    filter = trailingFilterMatch[1].toLowerCase();
    def = def.slice(0, trailingFilterMatch.index).trim();
  }
  const multipleMatch = def.match(/\s+(?:multiple(?:\s+of)?|divisible\s+by)\s+(\d+(?:\.\d+)?)$/i);
  if (multipleMatch) {
    const parsedMult = parseFloat(multipleMatch[1]);
    if (parsedMult > 0) multipleOf = parsedMult;
    def = def.slice(0, multipleMatch.index).trim();
  }
  let stepMode = "add";
  let stepVal;
  let hasExplicitStep = false;
  const explicitStepMatch = def.match(
    /\s+(?:with\s+step|step|by)\s*(\*|\/|x)?\s*(-?\d+(?:\.\d+)?)$/i
  );
  if (explicitStepMatch) {
    hasExplicitStep = true;
    const modePrefix = (explicitStepMatch[1] || "").toLowerCase();
    const rawStep = parseFloat(explicitStepMatch[2]);
    if (modePrefix === "*" || modePrefix === "x") {
      stepMode = "mul";
      stepVal = Math.abs(rawStep);
    } else if (modePrefix === "/") {
      stepMode = "div";
      stepVal = Math.abs(rawStep);
    } else {
      stepMode = "add";
      stepVal = rawStep;
    }
    def = def.slice(0, explicitStepMatch.index).trim();
  } else {
    const compactGeoMatch = def.match(/\s+(?:(\*|\/)\s*(\d+(?:\.\d+)?)|x(\d+(?:\.\d+)?))$/i);
    if (compactGeoMatch) {
      hasExplicitStep = true;
      if (compactGeoMatch[1] === "/") {
        stepMode = "div";
        stepVal = parseFloat(compactGeoMatch[2]);
      } else {
        stepMode = "mul";
        stepVal = parseFloat(compactGeoMatch[2] || compactGeoMatch[3]);
      }
      def = def.slice(0, compactGeoMatch.index).trim();
    }
  }
  let leftExpr = "";
  let rightExpr = "";
  let matchedSep = false;
  const dotIdx = def.indexOf("..");
  if (dotIdx > 0) {
    leftExpr = def.slice(0, dotIdx).trim();
    rightExpr = def.slice(dotIdx + 2).trim();
    matchedSep = true;
  } else {
    const wordSepMatch = hadBetween ? def.match(/^(.+?)\s+(?:\band\b|\bto\b)\s+(.+)$/i) : def.match(/^(.+?)\s+\bto\b\s+(.+)$/i);
    if (wordSepMatch) {
      leftExpr = wordSepMatch[1].trim();
      rightExpr = wordSepMatch[2].trim();
      matchedSep = true;
    } else if (hasExplicitStep) {
      const arithRangeMatch = def.match(/^(-?\d+(?:\.\d+)?)\s*(?:\+|-)\s*(-?\d+(?:\.\d+)?)$/);
      if (arithRangeMatch) {
        leftExpr = arithRangeMatch[1].trim();
        rightExpr = arithRangeMatch[2].trim();
        matchedSep = true;
      }
    } else {
      const hyphenMatch = def.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
      if (hyphenMatch) {
        const a = parseFloat(hyphenMatch[1]);
        const b = parseFloat(hyphenMatch[2]);
        if (Number.isFinite(a) && Number.isFinite(b) && a < b) {
          leftExpr = hyphenMatch[1].trim();
          rightExpr = hyphenMatch[2].trim();
          matchedSep = true;
        }
      }
    }
  }
  if (!matchedSep || !leftExpr || !rightExpr) return null;
  const hasDigitOrParens = (s) => /\d|\(|\+|-|\*|\//.test(s);
  const leftRes = resolveBoundValue(leftExpr, scope);
  const rightRes = resolveBoundValue(rightExpr, scope);
  if (leftRes.value === void 0 || rightRes.value === void 0) {
    if ((hasDigitOrParens(leftExpr) || hasDigitOrParens(rightExpr)) && (!leftRes.isLiteral || !rightRes.isLiteral)) {
      return {
        kind: "range",
        min: 0,
        max: 0,
        step: stepVal ?? 1,
        stepMode,
        filter,
        multipleOf,
        minExpr: leftExpr,
        maxExpr: rightExpr,
        unresolvedBounds: true
      };
    }
    return null;
  }
  const rawA = leftRes.value;
  const rawB = rightRes.value;
  const descending = rawA > rawB || stepVal !== void 0 && stepVal < 0;
  const min = Math.min(rawA, rawB);
  const max = Math.max(rawA, rawB);
  let step;
  if (stepMode === "mul" || stepMode === "div") {
    step = stepVal && stepVal > 1 ? stepVal : 2;
  } else {
    const absExplicit = stepVal !== void 0 ? Math.abs(stepVal) : void 0;
    const defaultStep = filter === "even" || filter === "odd" ? 2 : Number.isInteger(min) && Number.isInteger(max) ? 1 : 0.1;
    step = absExplicit && Number.isFinite(absExplicit) && absExplicit > 0 ? absExplicit : defaultStep;
  }
  return {
    kind: "range",
    min,
    max,
    step,
    stepMode,
    descending,
    filter,
    multipleOf,
    ...leftRes.isLiteral ? {} : { minExpr: leftExpr },
    ...rightRes.isLiteral ? {} : { maxExpr: rightExpr }
  };
}
function isRangeOrSetSpec(val) {
  return typeof val === "string" && parseRangeSpec(val) !== null;
}
function isFormulaOrRangeSpec(val) {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  if (NUMERIC_LITERAL_REGEX.test(trimmed)) return false;
  if (parseRangeSpec(trimmed) !== null) return true;
  return /[\+\-\*\/\%\^\(\)\?\:]|\b(?:fraction|frac|gcd|lcm|sqrt|cbrt|pow|mod|abs|sign|hypot|round|floor|ceil|min|max|factorial|fact|ncr|npr|ln|log|log10|exp|sind?|cosd?|tand?|sinr|cosr|tanr)\s*\(/i.test(
    trimmed
  );
}
function scanInlineVarDefinitions(fields) {
  const formulaVars = {};
  const scalarVars = {};
  const inlineRangeKeys = /* @__PURE__ */ new Set();
  for (const field of fields) {
    if (typeof field !== "string" || !field) continue;
    for (const { key, valStr } of extractInlineVarDefMatches(field)) {
      if (!valStr) continue;
      if (isRangeOrSetSpec(valStr) || isFormulaOrRangeSpec(valStr)) {
        formulaVars[key] = valStr;
        inlineRangeKeys.add(key);
      } else {
        const num = parseFloat(valStr);
        scalarVars[key] = !isNaN(num) && String(num) === valStr ? num : valStr;
      }
    }
  }
  return { formulaVars, scalarVars, inlineRangeKeys };
}

// src/utils/testFormatConverter.ts
var OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
function formatQuestionToText(q, index) {
  const lines = [];
  const qNum = index !== void 0 ? index + 1 : 1;
  lines.push(`Q${qNum}`);
  const qTopic = (q.topic || "").trim();
  lines.push(`Topic: ${qTopic.toLowerCase() === "general mathematics" ? "" : qTopic}`);
  const qSubtopic = (q.subtopic || "").trim();
  lines.push(`Subtopic: ${qSubtopic}`);
  lines.push(`Question: ${q.text || ""}`);
  if (q.imageUrl) {
    lines.push(`Image: ${q.imageUrl}`);
  }
  if (Array.isArray(q.options) && q.options.length > 0) {
    q.options.forEach((opt, idx) => {
      const letter = OPTION_LETTERS[idx] || String(idx + 1);
      lines.push(`${letter}: ${opt}`);
    });
  } else {
    lines.push("A: ");
    lines.push("B: ");
    lines.push("C: ");
    lines.push("D: ");
  }
  let correctLetter = "A";
  if (typeof q.correctOptionIndex === "number" && q.correctOptionIndex >= 0 && q.correctOptionIndex < OPTION_LETTERS.length) {
    correctLetter = OPTION_LETTERS[q.correctOptionIndex];
  } else if (typeof q.correctAnswer === "number" && q.correctAnswer >= 0 && q.correctAnswer < OPTION_LETTERS.length) {
    correctLetter = OPTION_LETTERS[q.correctAnswer];
  } else if (typeof q.correctAnswer === "string") {
    const trimmed = q.correctAnswer.trim().toUpperCase();
    if (OPTION_LETTERS.includes(trimmed)) {
      correctLetter = trimmed;
    } else {
      const parsedNum = parseInt(trimmed, 10);
      if (!isNaN(parsedNum) && parsedNum >= 0 && parsedNum < OPTION_LETTERS.length) {
        correctLetter = OPTION_LETTERS[parsedNum];
      } else if (Array.isArray(q.options)) {
        const foundIdx = q.options.findIndex((o) => String(o).trim().toLowerCase() === q.correctAnswer.toString().trim().toLowerCase());
        if (foundIdx >= 0 && foundIdx < OPTION_LETTERS.length) {
          correctLetter = OPTION_LETTERS[foundIdx];
        } else {
          correctLetter = q.correctAnswer || "A";
        }
      } else {
        correctLetter = q.correctAnswer || "A";
      }
    }
  }
  lines.push(`Correct: ${correctLetter}`);
  const explanation = q.explanation || q.solution;
  if (explanation && explanation.trim()) {
    lines.push(`Explanation: ${explanation.trim()}`);
  } else {
    lines.push("Explanation: ");
  }
  if (q.explanationImageUrl) {
    lines.push(`ExplanationImage: ${q.explanationImageUrl}`);
  }
  if (q.hint && q.hint.trim()) {
    lines.push(`Hint: ${q.hint.trim()}`);
  }
  const { inlineRangeKeys } = scanInlineVarDefinitions([
    q.text,
    ...Array.isArray(q.options) ? q.options : [],
    q.explanation,
    q.solution,
    q.hint
  ]);
  const varsToEmit = {};
  for (const [k, v] of Object.entries(q.fixedVars || {})) {
    if (isRangeOrSetSpec(v) || isFormulaOrRangeSpec(v)) {
      if (!inlineRangeKeys.has(k)) {
        varsToEmit[k] = v;
      }
      continue;
    }
    varsToEmit[k] = v;
  }
  for (const [k, v] of Object.entries(q.formulaVars || {})) {
    if (!inlineRangeKeys.has(k) && varsToEmit[k] === void 0) {
      varsToEmit[k] = v;
    }
  }
  if (Object.keys(varsToEmit).length > 0) {
    lines.push("Vars:");
    for (const [k, v] of Object.entries(varsToEmit)) {
      lines.push(`  ${k}: ${v}`);
    }
  }
  if (q.constraints && q.constraints.length > 0) {
    lines.push("Constraints:");
    for (const c of q.constraints) {
      lines.push(`  ${c}`);
    }
  }
  if (q.paperLayout && typeof q.paperLayout === "object" && Object.keys(q.paperLayout).length > 0) {
    lines.push(`PaperLayout: ${JSON.stringify(q.paperLayout)}`);
  }
  return lines.join("\n");
}
function formatTestToText(test) {
  const headerLines = [];
  const rawTitle = (test.title || "").trim();
  headerLines.push(`Title: ${rawTitle.toLowerCase() === "untitled assessment" ? "" : rawTitle}`);
  const rawTopic = (test.topic || "").trim();
  headerLines.push(`Topic: ${rawTopic.toLowerCase() === "general mathematics" ? "" : rawTopic}`);
  const timeLimit = test.timeLimitMinutes ?? test.time ?? 15;
  headerLines.push(`Time: ${timeLimit}`);
  if (test.description && test.description.trim()) {
    headerLines.push(`Description: ${test.description.trim()}`);
  }
  const questions = test.questions || [];
  if (questions.length === 0) {
    return headerLines.join("\n");
  }
  const formattedQuestions = questions.map((q, idx) => formatQuestionToText(q, idx));
  return `${headerLines.join("\n")}

${formattedQuestions.join("\n\n")}
`;
}

// src/lib/dynamicMathEngine/engineContract.ts
var SUPPORTED_FORMULA_FUNCTIONS = [
  "fraction",
  "frac",
  "gcd",
  "lcm",
  "sqrt",
  "cbrt",
  "pow",
  "mod",
  "abs",
  "sign",
  "hypot",
  "round",
  "floor",
  "ceil",
  "min",
  "max",
  "factorial",
  "fact",
  "ncr",
  "c",
  "npr",
  "p",
  "ln",
  "log",
  "log10",
  "exp",
  "sin",
  "sind",
  "cos",
  "cosd",
  "tan",
  "tand",
  "sinr",
  "cosr",
  "tanr"
];
var SUPPORTED_FORMULA_CONSTANTS = ["pi", "e", "true", "false"];
var KNOWN_FORMULA_IDENTIFIERS = /* @__PURE__ */ new Set([
  ...SUPPORTED_FORMULA_FUNCTIONS,
  ...SUPPORTED_FORMULA_CONSTANTS
]);
var STATIC_EXAMPLE_BLOCK = `Q1
Topic: Probability & Statistics
Subtopic: Impossible Events
Question: What is the probability of getting a number greater than 7 in a single throw of an unbiased 6-sided die?
A: 0
B: 1
C: 1/2
D: 1/6
Correct: A
Explanation: A standard die has outcomes S = {1, 2, 3, 4, 5, 6}. Getting a number strictly greater than 7 is an impossible event, so P(E) = 0.
Hint: List all possible outcomes on a standard 6-sided die.`;
var DYNAMIC_EXAMPLE_BLOCK = `Q2
Topic: Motion & Kinematics
Subtopic: Uniform Speed & Distance
Question: A train travels at a uniform speed of {s: 40 to 80 step 10} km/h for {t: 2 to 5} hours. What is the total distance covered by the train?
A: {s * t} km
B: {s * t + 20} km
C: {s * t - 20} km
D: {s * t + 40} km
Correct: A
Explanation: Distance = Speed \xD7 Time = {s} km/h \xD7 {t} hours = {s * t} km.
Hint: Multiply speed by elapsed time to find the total distance.
Vars:
  s: 60
  t: 3

Q3
Topic: Geometry & Trigonometry
Subtopic: Pythagorean Triples
Question: In a right-angled triangle, the two perpendicular legs have lengths {3 * k} cm and {4 * k} cm {#k = 1..4}. What is the length of the hypotenuse?
A: {5 * k} cm
B: {5 * k + 2} cm
C: {5 * k - 1} cm
D: {7 * k} cm
Correct: A
Explanation: By the Pythagorean theorem: Hypotenuse = \u221A(({3 * k})\xB2 + ({4 * k})\xB2) = \u221A({25 * k * k}) = {5 * k} cm.
Hint: Use the fundamental (3, 4, 5) Pythagorean triple scaled by factor k.
Vars:
  k: 2`;
function buildCanonicalAiAuthoringPrompt(mode = "txt", variant = "both", targetTopicHint) {
  const cleanTopic = (targetTopicHint || "").trim();
  const topicDirective = cleanTopic && cleanTopic.toLowerCase() !== "general mathematics" ? `Target Topic / Subject: ${cleanTopic}` : "Target Topic / Subject: [ENTER YOUR TOPIC OR SYLLABUS HERE]";
  const staticOnlyRules = `SIMPLE STATIC VERSION RULES (Ignore all dynamic variables completely):
- Purely conceptual, theorem/definition, proof, graphical interpretation, or invariant-answer questions (e.g., "probability of getting > 7 on a die is 0") MUST be kept strictly static.
- Ignore "{var}" placeholders, ignore ranges, and DO NOT include a "Vars:" section \u2014 keep the question minimal and clean.
- Standard LaTeX braces such as "$\\frac{3}{4}$" or "$\\text{Area}$" are automatically safe in Static questions and will NOT trigger dynamic mutation.
- DO NOT write "Type: Static" \u2014 Elevate automatically classifies questions without variables as Static (0% mutation guarantee).
- Always provide 4 strictly distinct MCQ options (A\u2013D), "Correct: <Letter>", clear LaTeX math ($...$), "Explanation:", and optional "Hint:".`;
  const dynamicRules = `DYNAMIC REMEDIAL VERSION RULES (Inline ranges + formulas + scalar Vars):
1. INLINE RANGES IN "Question:" (Place ranges ONLY inside Question text \u2014 NEVER put ranges inside "Vars:"):
   - Basic ranges: "{s: 40 to 80 step 10}", "{t: 2 to 5}" (step auto-defaults to 1), "{k = 1..4}", "{t: 2-5}", "{x: 40 + 80 step 10}"
   - Geometric steps: "{n: 2 to 64 *2}", "{x: 64 to 4 /2}"
   - Descending negative steps: "{k: 10 to 2 step -2}"
   - Filters: "{x: 2 to 20 even}", "{x: 1 to 19 odd}", "{p: prime 2 to 20}", "{x: 10 to 100 multiple 5}"
   - Dependent bounds: "{a: 6 to 10}" and "{b: 1 to (a - 1)}"
   - Discrete value sets: "{p: in [2, 3, 5, 7]}", "{p in [2, 3, 5, 7]}", "{p: [2, 3, 5, 7]}", "{p: 2 | 3 | 5 | 7}"
   - Silent declarations (leading "#"): "{#k = 1..4}" defines "k" dynamically without printing its number in the question sentence (e.g. "legs {3 * k} cm and {4 * k} cm {#k = 1..4}.").

2. INLINE FORMULAS IN OPTIONS & EXPLANATION:
   - Compute correct answer and distractors dynamically inside A/B/C/D and Explanation using "{expression}" so all 4 options stay valid and never collide.
   - ALWAYS keep function calls and math expressions INSIDE "{...}" (e.g. "{fraction(6 - k, 6)}", "{nCr(n, 2)}") \u2014 NEVER write bare function syntax outside braces like "fraction({n: 2..5}, 6)".
   - Supported functions ONLY (do NOT invent unsupported functions like integrate() or solve()):
     fraction(num, den), gcd(a, b), lcm(a, b), sqrt(x), cbrt(x), pow(a, b), mod(a, b), abs(x), sign(x), hypot(a, b), round(x, d), floor(x), ceil(x), min(a, b), max(a, b), factorial(n), nCr(n, r), nPr(n, r), ln(x), log10(x), exp(x), sin(deg), cos(deg), tan(deg), sinr(rad), cosr(rad), tanr(rad). Constants: pi, e.
   - Keep explanations synchronized with variables: e.g. "Distance = {s} \xD7 {t} = {s * t} km."

3. CONCRETE BASE VALUES ("Vars:" / JSON "fixedVars"):
   - Include "Vars:" (or omit it for ultra-compact mode) ONLY with unique concrete scalar values for the base preview question (e.g. "s: 60", "t: 3") \u2014 NEVER write range strings inside "Vars:".
   - DO NOT write "Type: Dynamic" \u2014 Elevate automatically detects Dynamic questions from the inline pattern.`;
  if (mode === "json") {
    return `ELEVATE MATH ENGINE JSON AUTHORING CONTRACT:
${staticOnlyRules}

${dynamicRules}

JSON SCHEMA RULES:
- Static question: set "isStatic": true, "isDynamic": false, omit "fixedVars" and "formulaVars".
- Dynamic question: put inline ranges in "text", formulas in "options" and "explanation", optional concrete scalar defaults in "fixedVars": { "s": 60, "t": 3 }, range strings in "formulaVars": { "s": "40 to 80 step 10", "t": "2 to 5" }, optional logical rules in "constraints": ["a > b"], and set "isDynamic": true.`;
  }
  if (variant === "static") {
    return `You are an Expert Exam Authoring AI Agent for Elevate Test Creator Studio.
${topicDirective}

GOAL:
Generate a clean, exam-ready multiple-choice assessment in Elevate's sequential .txt format that pastes directly into TestCodeEditor<TXT>.

${staticOnlyRules}

EXACT STATIC FORMAT TEMPLATE (Simple Version \u2014 Ignore Variables Completely):
Title: <Assessment Title>
Topic: ${cleanTopic || "<Topic Name>"}
Time: 20
Description: <Short 1-sentence description>

${STATIC_EXAMPLE_BLOCK}

SELF-CHECK BEFORE OUTPUT:
- Zero "{var}" placeholders, zero ranges, zero "Vars:" sections, zero "Type: Static" lines.
- Valid math ($...$ LaTeX where helpful), 4 strictly unique options A\u2013D, accurate "Correct: <Letter>", and complete step-by-step "Explanation:".

Now generate [NUMBER_OF_QUESTIONS, e.g. 10] high-yield STATIC questions for "${cleanTopic || "[YOUR TOPIC]"}" following this exact format.`;
  }
  if (variant === "dynamic") {
    return `You are an Expert Remedial Math Authoring AI Agent for Elevate Test Creator Studio.
${topicDirective}

GOAL:
Generate an adaptive, formula-driven mathematics test in Elevate's sequential .txt format that executes natively in Elevate's client-side Mathematical Remedial Engine and pastes directly into TestCodeEditor<TXT>.

${dynamicRules}

EXACT DYNAMIC FORMAT TEMPLATE:
Title: <Assessment Title>
Topic: ${cleanTopic || "<Topic Name>"}
Time: 20
Description: <Short 1-sentence description>

${DYNAMIC_EXAMPLE_BLOCK}

SELF-CHECK BEFORE OUTPUT:
- Ranges appear ONLY inside "Question:" (never inside "Vars:").
- "Vars:" holds ONLY single scalar base values (e.g. "s: 60") matching valid points inside the range.
- No "Type: Dynamic" line.
- Every function call uses ONLY supported functions listed above, and all 4 options A\u2013D are mathematically distinct for every value in the range.

Now generate [NUMBER_OF_QUESTIONS, e.g. 10] DYNAMIC questions for "${cleanTopic || "[YOUR TOPIC]"}" following this exact format.`;
  }
  return `You are an Expert Assessment Architect AI Agent for Elevate Test Creator Studio.
${topicDirective}

YOUR WORKSPACE WORKFLOW:
1. Analyze each question needed for the topic and classify it BEFORE writing:
   - If the question is conceptual, definitional, theorem-based, or invariant (changing numbers breaks the concept) -> use the **Simple Static Version** (ignore all variables, ranges, and "Vars:").
   - If the question is numerical, formula-based, or parameterizable -> use the **Dynamic Version** (inline ranges in "Question:", computed "{expressions}" in options/explanation, and concrete scalar values in "Vars:").
2. Output the entire assessment cleanly in Elevate's sequential .txt format so it pastes directly into TestCodeEditor<TXT>.
3. NEVER write "Type: Static" or "Type: Dynamic" \u2014 Elevate's parser detects Static vs Dynamic automatically from the question pattern.

--------------------------------------------------
A. SIMPLE STATIC VERSION (Conceptual / Invariant Questions \u2014 Ignore Variables)
--------------------------------------------------
- Simplify completely: NO "{var}" placeholders, NO ranges, NO "Vars:".
- Code template:

${STATIC_EXAMPLE_BLOCK}

--------------------------------------------------
B. DYNAMIC VERSION (Algorithmic Practice & Remedial Questions)
--------------------------------------------------
${dynamicRules}

- Code template:

Title: <Assessment Title>
Topic: ${cleanTopic || "<Topic Name>"}
Time: 20
Description: <Short 1-sentence description>

${STATIC_EXAMPLE_BLOCK}

${DYNAMIC_EXAMPLE_BLOCK}

--------------------------------------------------
FINAL AGENT QUALITY CHECKLIST BEFORE RESPONDING:
1. Static questions contain ZERO "{...}" variables and ZERO "Vars:".
2. Dynamic questions keep ranges inside "Question:" ONLY \u2014 "Vars:" holds ONLY concrete single numbers (or is omitted).
3. All 4 MCQ options (A, B, C, D) are strictly distinct and never collide or produce NaN/division by zero.
4. No unsupported functions (only use the exact supported list above).
5. Output ONLY clean sequential .txt code ready to paste directly into Elevate TestCodeEditor<TXT>.

Now generate [NUMBER_OF_QUESTIONS, e.g. 10] mixed Static & Dynamic questions for "${cleanTopic || "[YOUR TOPIC]"}" following this architecture.`;
}

// src/server/testStudioAiServices.ts
var CANDIDATE_MODELS2 = [
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-flash-latest"
];
async function withTimeout2(promise, timeoutMs = 25e3, errorMsg = "Gemini request timed out") {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMsg)), timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}
function getAiClient2(overrideApiKey) {
  const apiKey = overrideApiKey || process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Gemini API key is not configured");
  }
  return new GoogleGenAI2({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
async function generateWithFallback2(ai, params) {
  let lastErr = null;
  for (const model of CANDIDATE_MODELS2) {
    try {
      const response = await withTimeout2(
        ai.models.generateContent({
          model,
          contents: params.contents,
          config: params.config
        }),
        25e3,
        `Timed out querying ${model}`
      );
      if (response && response.text) {
        return response;
      }
    } catch (err) {
      lastErr = err;
      if (params.config?.tools) {
        try {
          const fallbackConfig = { ...params.config };
          delete fallbackConfig.tools;
          const fallbackRes = await withTimeout2(
            ai.models.generateContent({
              model,
              contents: params.contents,
              config: fallbackConfig
            }),
            2e4,
            `Timed out querying ${model} without tools`
          );
          if (fallbackRes && fallbackRes.text) {
            return fallbackRes;
          }
        } catch (fErr) {
          lastErr = fErr;
        }
      }
      continue;
    }
  }
  if (lastErr?.message?.includes("429") || lastErr?.message?.includes("RESOURCE_EXHAUSTED") || lastErr?.message?.includes("quota")) {
    return { text: "Notice: AI quota limit reached. Please try again shortly." };
  }
  throw lastErr || new Error("All candidate models failed during AI content generation.");
}
function cleanAndParseJson2(str) {
  if (!str || typeof str !== "string") return null;
  const trimmed = str.trim();
  try {
    return JSON.parse(trimmed);
  } catch (e) {
  }
  const stripped = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(stripped);
  } catch (e) {
  }
  let repaired = "";
  let inString = false;
  let isEscaped = false;
  for (let i = 0; i < stripped.length; i++) {
    const char = stripped[i];
    if (inString) {
      if (isEscaped) {
        isEscaped = false;
        repaired += char;
      } else if (char === "\\") {
        const nextChar = stripped[i + 1] || "";
        if (nextChar === '"' || nextChar === "\\" || nextChar === "/") {
          repaired += "\\";
          isEscaped = true;
        } else if (nextChar === "u" && /^[0-9a-fA-F]{4}/.test(stripped.substring(i + 2, i + 6))) {
          repaired += "\\";
          isEscaped = true;
        } else if (["n", "r", "t", "b", "f"].includes(nextChar)) {
          const followingChar = stripped[i + 2] || "";
          if (/^[a-zA-Z]/.test(followingChar)) {
            repaired += "\\\\";
          } else {
            repaired += "\\";
            isEscaped = true;
          }
        } else {
          repaired += "\\\\";
        }
      } else if (char === '"') {
        inString = false;
        repaired += char;
      } else if (char === "\n") {
        repaired += "\\n";
      } else if (char === "\r") {
        repaired += "\\r";
      } else if (char === "	") {
        repaired += "\\t";
      } else {
        repaired += char;
      }
    } else {
      if (char === '"') {
        inString = true;
      }
      repaired += char;
    }
  }
  repaired = repaired.replace(/,\s*([\}\]])/g, "$1");
  try {
    return JSON.parse(repaired);
  } catch (e) {
    try {
      let aggressive = stripped.replace(/([^\\])\\([a-zA-Z0-9{}()_^+=\-*\/])/g, "$1\\\\$2").replace(/,\s*([\}\]])/g, "$1").replace(/([{,]\s*)([a-zA-Z0-9_$]+)\s*:/g, '$1"$2":').replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, '"$1"');
      return JSON.parse(aggressive);
    } catch {
      return null;
    }
  }
}
function generateProceduralExamSvg(optsOrPrompt = "", questionText = "", options = [], explanation = "", targetType = "question", optionIndex) {
  let promptText = "";
  let posQuestionText = questionText;
  let posOptions = options;
  let posExplanation = explanation;
  let posTargetType = targetType;
  if (typeof optsOrPrompt === "object" && optsOrPrompt !== null) {
    promptText = optsOrPrompt.promptText || "";
    posQuestionText = optsOrPrompt.questionText || optsOrPrompt.targetContextText || "";
    posOptions = optsOrPrompt.options || [];
    posExplanation = optsOrPrompt.explanation || "";
    posTargetType = optsOrPrompt.targetType || "question";
  } else {
    promptText = String(optsOrPrompt || "");
  }
  const isQuestion = posTargetType === "question";
  const isSolution = posTargetType === "explanation";
  const combined = `${promptText} ${posQuestionText} ${posOptions.join(" ")} ${isSolution ? posExplanation : ""}`.toLowerCase();
  const esc = (txt) => txt.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  if (combined.includes("matrix") || combined.includes("determinant") || combined.includes("bmatrix") || combined.includes("pmatrix") || combined.includes("eigen")) {
    const matrixMatch = posQuestionText.match(/\\begin\{(?:p|b|v)?matrix\}([\s\S]*?)\\end\{(?:p|b|v)?matrix\}/i);
    let a11 = "a\u2081\u2081", a12 = "a\u2081\u2082", a21 = "a\u2082\u2081", a22 = "a\u2082\u2082";
    if (matrixMatch && matrixMatch[1]) {
      const rows = matrixMatch[1].split(/\\\\/);
      if (rows[0]) {
        const r1Cols = rows[0].split("&").map((s) => s.trim().replace(/[\$\\]/g, ""));
        if (r1Cols[0]) a11 = r1Cols[0];
        if (r1Cols[1]) a12 = r1Cols[1];
      }
      if (rows[1]) {
        const r2Cols = rows[1].split("&").map((s) => s.trim().replace(/[\$\\]/g, ""));
        if (r2Cols[0]) a21 = r2Cols[0];
        if (r2Cols[1]) a22 = r2Cols[1];
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <defs>
    <marker id="arrowBlue" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#2563eb" />
    </marker>
    <marker id="arrowRed" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#ef4444" />
    </marker>
  </defs>
  <text x="250" y="45" fill="#0f172a" font-family="system-ui, sans-serif" font-size="18" font-weight="bold" text-anchor="middle">${isQuestion ? "Given Matrix Structure" : "Matrix Determinant Resolution"}</text>
  <path d="M 160 85 L 135 85 L 135 255 L 160 255" fill="none" stroke="#0f172a" stroke-width="4" stroke-linecap="round" />
  <path d="M 340 85 L 365 85 L 365 255 L 340 255" fill="none" stroke="#0f172a" stroke-width="4" stroke-linecap="round" />
  <text x="185" y="145" fill="#0f172a" font-family="system-ui, sans-serif" font-size="28" font-weight="bold" text-anchor="middle">${esc(a11)}</text>
  <text x="315" y="145" fill="#0f172a" font-family="system-ui, sans-serif" font-size="28" font-weight="bold" text-anchor="middle">${esc(a12)}</text>
  <text x="185" y="225" fill="#0f172a" font-family="system-ui, sans-serif" font-size="28" font-weight="bold" text-anchor="middle">${esc(a21)}</text>
  <text x="315" y="225" fill="#0f172a" font-family="system-ui, sans-serif" font-size="28" font-weight="bold" text-anchor="middle">${esc(a22)}</text>
  ${!isQuestion ? `
  <line x1="165" y1="120" x2="335" y2="230" stroke="#2563eb" stroke-width="3" stroke-dasharray="6,4" marker-end="url(#arrowBlue)" />
  <text x="340" y="265" fill="#2563eb" font-family="system-ui, sans-serif" font-size="13" font-weight="bold">(+) Primary</text>
  <line x1="335" y1="120" x2="165" y2="230" stroke="#ef4444" stroke-width="3" stroke-dasharray="6,4" marker-end="url(#arrowRed)" />
  <text x="100" y="265" fill="#ef4444" font-family="system-ui, sans-serif" font-size="13" font-weight="bold">(-) Secondary</text>
  <rect x="80" y="295" width="340" height="38" rx="8" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.5" />
  <text x="250" y="320" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" text-anchor="middle">det(A) = (${esc(a11)} \xB7 ${esc(a22)}) \u2212 (${esc(a12)} \xB7 ${esc(a21)})</text>
  ` : `
  <rect x="120" y="290" width="260" height="36" rx="8" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1.5" />
  <text x="250" y="314" fill="#475569" font-family="system-ui, sans-serif" font-size="13" font-weight="bold" text-anchor="middle">Evaluate properties of Matrix A</text>
  `}
</svg>`;
  }
  if (combined.includes("triangle") || combined.includes("hypotenuse") || combined.includes("pythagor") || combined.includes("sin") || combined.includes("cos") || combined.includes("tan") || combined.includes("angle") || combined.includes("perimeter")) {
    const angleMatch = posQuestionText.match(/([0-9]{2,3})\s*(?:°|deg|degrees)/i);
    const angleLabel = angleMatch ? `${angleMatch[1]}\xB0` : "\u03B8";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <polygon points="100,270 410,270 100,75" fill="#f8fafc" stroke="#0f172a" stroke-width="2.5" />
  <rect x="100" y="244" width="26" height="26" fill="none" stroke="#0f172a" stroke-width="1.5" />
  <path d="M 360,270 A 50,50 0 0,0 348,230" fill="none" stroke="#2563eb" stroke-width="2.5" />
  <text x="325" y="258" fill="#2563eb" font-family="system-ui, sans-serif" font-size="16" font-weight="bold">${angleLabel}</text>
  <circle cx="100" cy="75" r="4.5" fill="#0f172a" />
  <circle cx="100" cy="270" r="4.5" fill="#0f172a" />
  <circle cx="410" cy="270" r="4.5" fill="#0f172a" />
  <text x="90" y="65" fill="#0f172a" font-family="system-ui, sans-serif" font-size="16" font-weight="bold">A</text>
  <text x="75" y="285" fill="#0f172a" font-family="system-ui, sans-serif" font-size="16" font-weight="bold">B (90\xB0)</text>
  <text x="425" y="285" fill="#0f172a" font-family="system-ui, sans-serif" font-size="16" font-weight="bold">C</text>
  <text x="250" y="300" fill="#334155" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" text-anchor="middle">Base (b)</text>
  <text x="40" y="175" fill="#334155" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">Height (a)</text>
  <text x="275" y="160" fill="#0284c7" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">${isQuestion ? "Hypotenuse (c = ?)" : "Hypotenuse (c = \u221A(a\xB2+b\xB2))"}</text>
  ${!isQuestion ? `
  <text x="250" y="35" fill="#0f172a" font-family="system-ui, sans-serif" font-size="15" font-weight="bold" text-anchor="middle">sin(${angleLabel}) = a/c,  cos(${angleLabel}) = b/c,  tan(${angleLabel}) = a/b</text>
  ` : `
  <text x="250" y="35" fill="#0f172a" font-family="system-ui, sans-serif" font-size="15" font-weight="bold" text-anchor="middle">Right Triangle ABC (\u2220B = 90\xB0)</text>
  `}
</svg>`;
  }
  if (combined.includes("circle") || combined.includes("radius") || combined.includes("chord") || combined.includes("tangent") || combined.includes("secant") || combined.includes("diameter")) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <circle cx="230" cy="175" r="115" fill="#f8fafc" stroke="#0f172a" stroke-width="2.5" />
  <circle cx="230" cy="175" r="5" fill="#0f172a" />
  <text x="240" y="170" fill="#0f172a" font-family="system-ui, sans-serif" font-size="15" font-weight="bold">O (Center)</text>
  <line x1="230" y1="175" x2="345" y2="175" stroke="#2563eb" stroke-width="2.5" stroke-dasharray="4" />
  <text x="280" y="165" fill="#2563eb" font-family="system-ui, sans-serif" font-size="15" font-weight="bold">Radius r</text>
  <line x1="345" y1="35" x2="345" y2="315" stroke="#ef4444" stroke-width="2.5" />
  <circle cx="345" cy="175" r="5" fill="#ef4444" />
  <text x="360" y="90" fill="#ef4444" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">Tangent Line (L)</text>
  <text x="360" y="180" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">P (Point of Tangency)</text>
  <rect x="320" y="150" width="25" height="25" fill="none" stroke="#2563eb" stroke-width="1.5" />
  ${!isQuestion ? `
  <text x="250" y="335" fill="#0f172a" font-family="system-ui, sans-serif" font-size="13" font-weight="bold" text-anchor="middle">Radius is Perpendicular to Tangent at Point of Contact (OP \u22A5 L)</text>
  ` : `
  <text x="250" y="335" fill="#0f172a" font-family="system-ui, sans-serif" font-size="13" font-weight="bold" text-anchor="middle">Circle with Center O and Tangent Line L at Point P</text>
  `}
</svg>`;
  }
  if (combined.includes("incline") || combined.includes("friction") || combined.includes("gravity") || combined.includes("force") || combined.includes("newton") || combined.includes("acceleration") || combined.includes("mass") || combined.includes("pulley")) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <defs>
    <marker id="arrRed" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#ef4444" />
    </marker>
    <marker id="arrBlue" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#2563eb" />
    </marker>
    <marker id="arrGreen" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#059669" />
    </marker>
  </defs>
  <polygon points="60,280 440,280 440,110" fill="#f8fafc" stroke="#334155" stroke-width="2.5" />
  <rect x="250" y="145" width="70" height="50" rx="3" transform="rotate(-24 285 170)" fill="#e2e8f0" stroke="#0f172a" stroke-width="2" />
  <text x="280" y="175" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">m</text>
  <circle cx="285" cy="170" r="4" fill="#0f172a" />
  <line x1="285" y1="170" x2="285" y2="250" stroke="#ef4444" stroke-width="2.5" marker-end="url(#arrRed)" />
  <text x="295" y="245" fill="#ef4444" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">F_g = mg</text>
  <line x1="285" y1="170" x2="255" y2="95" stroke="#2563eb" stroke-width="2.5" marker-end="url(#arrBlue)" />
  <text x="235" y="90" fill="#2563eb" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">Normal Force (N)</text>
  ${!isQuestion ? `
  <line x1="285" y1="170" x2="345" y2="145" stroke="#059669" stroke-width="2.5" marker-end="url(#arrGreen)" />
  <text x="355" y="145" fill="#059669" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">Friction (f = \u03BCN)</text>
  <text x="250" y="35" fill="#0f172a" font-family="system-ui, sans-serif" font-size="15" font-weight="bold" text-anchor="middle">Force Balance: N = mg\xB7cos(\u03B8),  F_net = mg\xB7sin(\u03B8) \u2212 f</text>
  ` : `
  <text x="250" y="35" fill="#0f172a" font-family="system-ui, sans-serif" font-size="15" font-weight="bold" text-anchor="middle">Mass m on Incline Plane of Angle \u03B8</text>
  `}
  <path d="M 120,280 A 60,60 0 0,0 114,255" fill="none" stroke="#0f172a" stroke-width="1.5" />
  <text x="135" y="270" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">\u03B8</text>
</svg>`;
  }
  if (combined.includes("circuit") || combined.includes("resistor") || combined.includes("voltage") || combined.includes("current") || combined.includes("capacitor") || combined.includes("ohm") || combined.includes("battery")) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <defs>
    <marker id="arrCur" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#2563eb" />
    </marker>
  </defs>
  <text x="250" y="40" fill="#0f172a" font-family="system-ui, sans-serif" font-size="17" font-weight="bold" text-anchor="middle">Electrical Circuit Schematic</text>
  <line x1="80" y1="90" x2="200" y2="90" stroke="#0f172a" stroke-width="2.5" />
  <path d="M 200 90 L 210 75 L 230 105 L 250 75 L 270 105 L 290 75 L 300 90" fill="none" stroke="#2563eb" stroke-width="3" />
  <text x="250" y="65" fill="#2563eb" font-family="system-ui, sans-serif" font-size="15" font-weight="bold" text-anchor="middle">Resistor R</text>
  <line x1="300" y1="90" x2="420" y2="90" stroke="#0f172a" stroke-width="2.5" />
  <line x1="420" y1="90" x2="420" y2="260" stroke="#0f172a" stroke-width="2.5" />
  <line x1="420" y1="260" x2="270" y2="260" stroke="#0f172a" stroke-width="2.5" />
  <line x1="270" y1="245" x2="270" y2="275" stroke="#ef4444" stroke-width="4" />
  <line x1="250" y1="252" x2="250" y2="268" stroke="#0f172a" stroke-width="3" />
  <text x="278" y="240" fill="#ef4444" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">+</text>
  <text x="240" y="240" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">-</text>
  <text x="260" y="300" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" text-anchor="middle">Voltage V</text>
  <line x1="250" y1="260" x2="80" y2="260" stroke="#0f172a" stroke-width="2.5" />
  <line x1="80" y1="260" x2="80" y2="90" stroke="#0f172a" stroke-width="2.5" />
  ${!isQuestion ? `
  <line x1="120" y1="70" x2="160" y2="70" stroke="#2563eb" stroke-width="2" marker-end="url(#arrCur)" />
  <text x="140" y="60" fill="#2563eb" font-family="system-ui, sans-serif" font-size="13" font-weight="bold">I = V/R</text>
  ` : `
  <text x="140" y="60" fill="#64748b" font-family="system-ui, sans-serif" font-size="13" font-weight="bold">Current I = ?</text>
  `}
</svg>`;
  }
  if (combined.includes("venn") || combined.includes("set") || combined.includes("probability") || combined.includes("union") || combined.includes("intersection")) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <rect x="50" y="40" width="400" height="270" rx="12" fill="#f8fafc" stroke="#475569" stroke-width="2" />
  <text x="75" y="70" fill="#475569" font-family="system-ui, sans-serif" font-size="16" font-weight="bold">Universal Set (U)</text>
  <circle cx="205" cy="180" r="95" fill="#3b82f6" fill-opacity="0.25" stroke="#2563eb" stroke-width="2.5" />
  <circle cx="295" cy="180" r="95" fill="#10b981" fill-opacity="0.25" stroke="#059669" stroke-width="2.5" />
  <text x="160" y="185" fill="#1e3a8a" font-family="system-ui, sans-serif" font-size="18" font-weight="bold">Set A</text>
  <text x="330" y="185" fill="#064e3b" font-family="system-ui, sans-serif" font-size="18" font-weight="bold">Set B</text>
  <text x="250" y="185" fill="#0f172a" font-family="system-ui, sans-serif" font-size="16" font-weight="bold" text-anchor="middle">A \u2229 B</text>
  ${!isQuestion ? `
  <text x="250" y="325" fill="#0f172a" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" text-anchor="middle">n(A \u222A B) = n(A) + n(B) \u2212 n(A \u2229 B)</text>
  ` : `
  <text x="250" y="325" fill="#475569" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" text-anchor="middle">Venn Diagram: Sets A and B</text>
  `}
</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
  <rect width="100%" height="100%" fill="#ffffff" />
  <defs>
    <marker id="axisArrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#475569" />
    </marker>
  </defs>
  <line x1="50" y1="140" x2="450" y2="140" stroke="#f1f5f9" stroke-width="1.5" />
  <line x1="50" y1="210" x2="450" y2="210" stroke="#f1f5f9" stroke-width="1.5" />
  <line x1="180" y1="40" x2="180" y2="300" stroke="#f1f5f9" stroke-width="1.5" />
  <line x1="320" y1="40" x2="320" y2="300" stroke="#f1f5f9" stroke-width="1.5" />
  <line x1="50" y1="270" x2="465" y2="270" stroke="#475569" stroke-width="2" marker-end="url(#axisArrow)" />
  <line x1="90" y1="310" x2="90" y2="30" stroke="#475569" stroke-width="2" marker-end="url(#axisArrow)" />
  <text x="470" y="275" fill="#475569" font-family="system-ui, sans-serif" font-size="15" font-weight="bold">x</text>
  <text x="85" y="20" fill="#475569" font-family="system-ui, sans-serif" font-size="15" font-weight="bold">y</text>
  <text x="75" y="285" fill="#475569" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">O</text>
  <path d="M 90 250 Q 255 35 420 250" fill="none" stroke="#2563eb" stroke-width="3.5" />
  <circle cx="255" cy="142" r="5.5" fill="#ef4444" />
  <text x="268" y="135" fill="#ef4444" font-family="system-ui, sans-serif" font-size="14" font-weight="bold">${isQuestion ? "Vertex (h, k)" : "Critical Point (x\u2080, y\u2080)"}</text>
  <line x1="255" y1="142" x2="255" y2="270" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4" />
  <line x1="90" y1="142" x2="255" y2="142" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="4" />
  <text x="255" y="290" fill="#64748b" font-family="system-ui, sans-serif" font-size="12" font-weight="bold" text-anchor="middle">${isQuestion ? "h" : "x\u2080"}</text>
  <text x="65" y="146" fill="#64748b" font-family="system-ui, sans-serif" font-size="12" font-weight="bold">${isQuestion ? "k" : "y\u2080"}</text>
  ${!isQuestion ? `
  <line x1="180" y1="142" x2="330" y2="142" stroke="#059669" stroke-width="2" stroke-dasharray="6,3" />
  <text x="340" y="146" fill="#059669" font-family="system-ui, sans-serif" font-size="13" font-weight="bold">f'(x\u2080) = 0</text>
  ` : ""}
  <text x="245" y="65" fill="#2563eb" font-family="system-ui, sans-serif" font-size="16" font-weight="bold">y = f(x)</text>
</svg>`;
}
async function generateTechnicalExamSvg(ai, questionText, options = [], explanation = "", userPrompt = "", currentSvg = "", mode = "generate", targetType = "question", optionIndex) {
  const isQuestion = targetType === "question";
  const isSolution = targetType === "explanation";
  const isOption = targetType === "option";
  const optionsText = Array.isArray(options) && options.length > 0 ? `
Options:
${options.map((opt, i) => `${String.fromCharCode(65 + i)}) ${opt}`).join("\n")}` : "";
  const explanationText = isSolution && explanation ? `
Solution/Explanation Context:
${explanation}` : "";
  let roleGuidelines = "";
  if (isQuestion) {
    roleGuidelines = `CRITICAL MANDATE - QUESTION DIAGRAM:
- You are generating the diagram for the QUESTION STATEMENT.
- Illustrate ONLY the visual problem statement, initial setup, given geometric figures, coordinate curves $y=f(x)$, circuit components, or forces described in the problem.
- DO NOT reveal the final answer, step-by-step mathematical proof, or calculated derived solution in the diagram.
- Use standard question notation for unknowns (e.g. "?", angle "\u03B8", unknown length "x", or velocity "v\u2080").
- DO NOT add extra unsolicited elements; only add elements that belong to the question's premise.`;
  } else if (isSolution) {
    roleGuidelines = `CRITICAL MANDATE - SOLUTION / EXPLANATION DIAGRAM:
- You are generating the diagram for the STEP-BY-STEP SOLUTION / EXPLANATION.
- Illustrate the mathematical resolution, proof steps, auxiliary construction dashed lines, angle bisectors, resolved force components (mg\xB7sin\u03B8, mg\xB7cos\u03B8), shaded areas under curves for integration, critical points, or solved result values explicitly.`;
  } else if (isOption) {
    const optLetter = optionIndex !== void 0 ? String.fromCharCode(65 + optionIndex) : "Choice";
    const optText = options[optionIndex || 0] || "";
    roleGuidelines = `CRITICAL MANDATE - OPTION DIAGRAM:
- You are generating the specific diagram variant for Option ${optLetter} ("${optText}").
- Accurately illustrate the graph, geometric figure, or schematic corresponding specifically to this option choice.`;
  }
  const systemInstruction = `You are an elite scientific Python Matplotlib, TikZ, and vector graphics renderer for academic STEM exam papers (JEE Advanced, CBSE, SAT, NEET, AP Calculus/Physics/Chemistry).
Your task is to produce a clean, publication-grade, high-precision SVG vector diagram that directly and faithfully illustrates the specific STEM concepts.

${roleGuidelines}

General Guidelines:
1. Output ONLY the raw <svg> element. DO NOT include markdown code fences (\`\`\`xml or \`\`\`svg), and do not include any conversational commentary.
2. SVG Container: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 350" width="500" height="350">
3. Background: Always include <rect width="100%" height="100%" fill="#ffffff" /> as the very first child.
4. Colors: High-contrast academic publication palette. Main lines/shapes in deep navy/slate (#0f172a, #1e293b, stroke-width 2 to 3). Accents in math blue (#2563eb), emerald (#059669), crimson (#ef4444), amber (#d97706).
5. Typography: All math labels, vertices (A, B, C), angles (\u03B8, \u03B1, 90\xB0), coordinate axes, forces (F, N, mg, T), values, and units must be crisp and legible with font-family="system-ui, -apple-system, sans-serif" font-weight="bold" fill="#0f172a".
6. Specificity:
   - For Matrices: Render neat brackets, numbers/symbols in a grid.
   - For Geometry: Draw exact angles, labeled vertices, side lengths, right-angle marks.
   - For Coordinate Graphs / Calculus: Clear X and Y axes, origin O, curve with equation label, labeled domain.
   - For Physics: Standard free-body diagrams, force arrows with labels, incline planes, or clean circuit schematics.
7. If mode is "edit" and an existing SVG is provided, update or add the requested modifications faithfully.`;
  const promptContent = mode === "edit" && currentSvg ? `Edit the following technical SVG diagram according to user instructions:
USER EDIT REQUEST: ${userPrompt || "Improve precision, clarity, and labels"}
TARGET: ${targetType.toUpperCase()}
QUESTION CONTEXT:
${questionText}${optionsText}${explanationText}

CURRENT SVG CODE:
${currentSvg}

Generate the updated complete <svg> element reflecting these edits.` : `Generate a publication-grade scientific exam diagram for the following ${targetType.toUpperCase()}:
QUESTION STATEMENT:
${questionText || userPrompt}
${optionsText}${explanationText}

SPECIFIC DIAGRAM INSTRUCTIONS:
${userPrompt || "Create the most accurate, textbook-standard technical diagram illustrating this question."}

Generate the complete <svg> element.`;
  let generatedSvg = "";
  const candidateModels = CANDIDATE_MODELS2;
  for (const modelName of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: {
          parts: [{ text: promptContent }]
        },
        config: {
          systemInstruction,
          temperature: 0.2
        }
      });
      const rawText = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const match = rawText.match(/<svg[\s\S]*?<\/svg>/i);
      if (match && match[0]) {
        generatedSvg = match[0].trim();
        break;
      }
    } catch (e) {
      const errMessage = String(e?.message || "").toLowerCase();
      const errString = JSON.stringify(e || {});
      const isQuota = errMessage.includes("429") || errMessage.includes("quota") || errMessage.includes("resource_exhausted") || errString.includes("429") || errString.includes("resource_exhausted");
      if (isQuota) {
        console.log("Gemini API rate limit reached during diagram generation, seamlessly switching to procedural engine.");
        break;
      }
      console.log(`Model ${modelName} diagram generation retry/next:`, e?.status || e?.code || "attempt");
    }
  }
  if (!generatedSvg) {
    generatedSvg = generateProceduralExamSvg(userPrompt, questionText, options, explanation, targetType, optionIndex);
  }
  const encodedSvg = encodeURIComponent(generatedSvg);
  const dataUrl = `data:image/svg+xml;utf8,${encodedSvg}`;
  return { svg: generatedSvg, dataUrl };
}
function generateDynamicQuestionFromPrompt(prompt, index, defaultTopic = "Mathematics") {
  const p = (prompt || "").toLowerCase();
  const nextNum = index + 1;
  if (p.includes("quadratic") || p.includes("parabola") || p.includes("roots")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `Find the roots of the quadratic equation: $$x^2 - ${5 + nextNum}x + ${6 + nextNum * 2} = 0$$`,
      type: "mcq",
      options: [`$x = 2, ${3 + nextNum}$`, `$x = 1, ${4 + nextNum}$`, `$x = 0, ${nextNum}$`, `$x = -2, -${3 + nextNum}$`],
      correctAnswer: `$x = 2, ${3 + nextNum}$`,
      explanation: `Factoring the quadratic equation yields $(x - 2)(x - ${3 + nextNum}) = 0$, giving real solutions $x = 2$ and $x = ${3 + nextNum}$.`,
      points: 1
    };
  }
  if (p.includes("derivative") || p.includes("differentiation") || p.includes("calculus")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `Find the derivative $\\frac{dy}{dx}$ of $$y = ${nextNum}x^3 + 4x^2 - 7$$`,
      type: "mcq",
      options: [`$${3 * nextNum}x^2 + 8x$`, `$${nextNum}x^2 + 4x$`, `$${6 * nextNum}x + 8$`, `$3x^2 + 8x - 7$`],
      correctAnswer: `$${3 * nextNum}x^2 + 8x$`,
      explanation: `Applying the power rule $\\frac{d}{dx}[x^n] = n x^{n-1}$, we differentiate term-by-term: $3 \\cdot ${nextNum} x^2 + 8x = ${3 * nextNum}x^2 + 8x$.`,
      points: 1
    };
  }
  if (p.includes("integration") || p.includes("integral") || p.includes("area under")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `Evaluate the definite integral: $$\\int_{0}^{${nextNum}} (2x + 1) \\, dx$$`,
      type: "mcq",
      options: [`$${nextNum * nextNum + nextNum}$`, `$${nextNum * nextNum}$`, `$${2 * nextNum}$`, `$${nextNum + 5}$`],
      correctAnswer: `$${nextNum * nextNum + nextNum}$`,
      explanation: `The antiderivative is $x^2 + x$. Evaluating from $0$ to $${nextNum}$: $(${nextNum})^2 + (${nextNum}) = ${nextNum * nextNum + nextNum}$.`,
      points: 1
    };
  }
  if (p.includes("probability") || p.includes("bayes") || p.includes("dice") || p.includes("coin")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `What is the probability of getting a number strictly greater than {k: 1 to 5} in a single throw of an unbiased 6-sided die?`,
      type: "mcq",
      options: [
        `{fraction(6 - k, 6)}`,
        `{fraction(k, 6)}`,
        `{fraction(6 - k + 1, 6)}`,
        `1/6`
      ],
      correctAnswer: `A`,
      correctOptionIndex: 0,
      explanation: `Sample space S = {1, 2, 3, 4, 5, 6}. Favorable outcomes strictly greater than {k} are {6 - k}. Therefore, P = {fraction(6 - k, 6)}.`,
      fixedVars: { k: 2 },
      formulaVars: { k: "1 to 5" },
      isDynamic: true,
      points: 1
    };
  }
  if (p.includes("trigonometry") || p.includes("sin") || p.includes("cos") || p.includes("tan")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `Simplify the trigonometric expression: $$\\sin^2(${nextNum}\\theta) + \\cos^2(${nextNum}\\theta) + \\tan^2(${nextNum}\\theta)$$`,
      type: "mcq",
      options: [`$\\sec^2(${nextNum}\\theta)$`, `$1$`, `$\\csc^2(${nextNum}\\theta)$`, `$\\tan^2(${nextNum}\\theta)$`],
      correctAnswer: `$\\sec^2(${nextNum}\\theta)$`,
      explanation: `Since $\\sin^2(u) + \\cos^2(u) = 1$, the expression becomes $1 + \\tan^2(${nextNum}\\theta) = \\sec^2(${nextNum}\\theta)$.`,
      points: 1
    };
  }
  if (p.includes("physics") || p.includes("circuit") || p.includes("voltage") || p.includes("resistor")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `A circuit has a voltage source $V = ${12 * nextNum}\\text{ V}$ and a resistor $R = ${4 * nextNum}\\text{ }\\Omega$. Calculate the current $I$.`,
      type: "mcq",
      options: [`$3\\text{ A}$`, `$4\\text{ A}$`, `$48\\text{ A}$`, `$1.5\\text{ A}$`],
      correctAnswer: `$3\\text{ A}$`,
      explanation: `Using Ohm's Law $I = \\frac{V}{R} = \\frac{${12 * nextNum}}{${4 * nextNum}} = 3\\text{ A}$.`,
      points: 1
    };
  }
  if (p.includes("matrix") || p.includes("determinant") || p.includes("eigen")) {
    return {
      id: `q_${Date.now()}_${index}`,
      text: `Find the determinant of the matrix $M = \\begin{pmatrix} ${nextNum + 2} & 1 \\\\ 3 & ${nextNum + 1} \\end{pmatrix}$.`,
      type: "mcq",
      options: [
        `$${(nextNum + 2) * (nextNum + 1) - 3}$`,
        `$${(nextNum + 2) * (nextNum + 1)}$`,
        `$${nextNum + 2 + (nextNum + 1)}$`,
        `$0$`
      ],
      correctAnswer: `$${(nextNum + 2) * (nextNum + 1) - 3}$`,
      explanation: `Determinant of a $2\\times2$ matrix is $ad - bc = (${nextNum + 2})(${nextNum + 1}) - (1)(3) = ${(nextNum + 2) * (nextNum + 1) - 3}$.`,
      points: 1
    };
  }
  const cleanPromptTitle = prompt.replace(/add|question|create|make|generate|change|update/gi, "").trim() || defaultTopic;
  return {
    id: `q_${Date.now()}_${index}`,
    text: `Solve the problem related to ${cleanPromptTitle}: $$f(x) = ${nextNum}x^2 + 3x + 1$$`,
    type: "mcq",
    options: [`$${nextNum + 4}$`, `$${nextNum + 1}$`, `$0$`, `$-1$`],
    correctAnswer: `$${nextNum + 4}$`,
    explanation: `Substituting $x = 1$ gives $f(1) = ${nextNum}(1)^2 + 3(1) + 1 = ${nextNum + 4}$.`,
    points: 1
  };
}
async function attachDiagramsToQuestion(aiParam, qObj, rawPrompt) {
  let ai = aiParam;
  try {
    if (!ai) ai = getAiClient2();
  } catch {
  }
  const lowerP = rawPrompt.toLowerCase();
  const isSolutionDiagram = lowerP.includes("solution") || lowerP.includes("explanation") || lowerP.includes("step") || lowerP.includes("proof");
  const isOptionDiagram = lowerP.includes("option") || lowerP.includes("choice");
  const isQuestionDiagram = lowerP.includes("question") || lowerP.includes("statement") || lowerP.includes("problem") || !isSolutionDiagram && !isOptionDiagram;
  if (isSolutionDiagram) {
    try {
      const generated = await generateTechnicalExamSvg(
        ai,
        qObj.text || "",
        qObj.options || [],
        qObj.explanation || "",
        rawPrompt,
        "",
        "generate",
        "explanation"
      );
      qObj.explanationImageUrl = generated.dataUrl;
    } catch {
      const fallbackSvg = generateProceduralExamSvg({
        promptText: rawPrompt,
        questionText: qObj.text || "",
        options: qObj.options || [],
        explanation: qObj.explanation || "",
        targetType: "explanation"
      });
      qObj.explanationImageUrl = `data:image/svg+xml;utf8,${encodeURIComponent(fallbackSvg)}`;
    }
  }
  if (isOptionDiagram) {
    const optMatch = lowerP.match(/(?:option|choice)\s*([a-d1-4])/i);
    let optIndicesToTarget = [];
    if (optMatch) {
      const matchedVal = optMatch[1].toLowerCase();
      if (matchedVal === "a" || matchedVal === "1") optIndicesToTarget = [0];
      else if (matchedVal === "b" || matchedVal === "2") optIndicesToTarget = [1];
      else if (matchedVal === "c" || matchedVal === "3") optIndicesToTarget = [2];
      else if (matchedVal === "d" || matchedVal === "4") optIndicesToTarget = [3];
    } else {
      const optsCount = qObj.options?.length || 4;
      optIndicesToTarget = Array.from({ length: optsCount }, (_, i) => i);
    }
    if (!Array.isArray(qObj.optionImages)) {
      qObj.optionImages = new Array(qObj.options?.length || 4).fill(void 0);
    }
    for (const oIdx of optIndicesToTarget) {
      try {
        const generated = await generateTechnicalExamSvg(
          ai,
          qObj.text || "",
          qObj.options || [],
          qObj.explanation || "",
          rawPrompt,
          "",
          "generate",
          "option",
          oIdx
        );
        qObj.optionImages[oIdx] = generated.dataUrl;
      } catch {
        const fallbackSvg = generateProceduralExamSvg({
          promptText: rawPrompt,
          questionText: qObj.text || "",
          options: qObj.options || [],
          explanation: qObj.explanation || "",
          targetType: "option",
          optionIndex: oIdx
        });
        qObj.optionImages[oIdx] = `data:image/svg+xml;utf8,${encodeURIComponent(fallbackSvg)}`;
      }
    }
  }
  if (isQuestionDiagram) {
    const currentImg = qObj.imageUrl || "";
    let currentSvgDecoded = "";
    if (currentImg.startsWith("data:image/svg+xml")) {
      try {
        const dataPart = currentImg.split(",")[1] || "";
        currentSvgDecoded = decodeURIComponent(dataPart);
      } catch {
      }
    }
    const isEditMode = lowerP.includes("edit") || lowerP.includes("modify") || lowerP.includes("update") || lowerP.includes("change");
    try {
      const generated = await generateTechnicalExamSvg(
        ai,
        qObj.text || "",
        qObj.options || [],
        qObj.explanation || "",
        rawPrompt,
        currentSvgDecoded,
        isEditMode && currentSvgDecoded ? "edit" : "generate",
        "question"
      );
      qObj.imageUrl = generated.dataUrl;
      if (qObj.paperLayout) {
        qObj.paperLayout.imageUrl = generated.dataUrl;
      }
    } catch {
      const fallbackSvg = generateProceduralExamSvg({
        promptText: rawPrompt,
        questionText: qObj.text || "",
        options: qObj.options || [],
        explanation: qObj.explanation || "",
        targetType: "question"
      });
      const uri = `data:image/svg+xml;utf8,${encodeURIComponent(fallbackSvg)}`;
      qObj.imageUrl = uri;
      if (qObj.paperLayout) {
        qObj.paperLayout.imageUrl = uri;
      }
    }
  }
}
async function handleGenerateDiagram(req, res) {
  try {
    const {
      prompt = "",
      targetType = "question",
      optionIndex,
      targetContextText = "",
      questionText = "",
      questionOptions = [],
      questionExplanation = "",
      currentSvg = "",
      mode = "generate"
    } = req.body;
    const effectiveQuestionText = targetContextText || questionText;
    const ai = getAiClient2();
    const result = await generateTechnicalExamSvg(
      ai,
      effectiveQuestionText,
      questionOptions,
      questionExplanation,
      prompt,
      currentSvg,
      mode,
      targetType,
      optionIndex
    );
    return res.json({
      success: true,
      svg: result.svg,
      imageUrl: result.dataUrl,
      prompt,
      targetType,
      mode,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  } catch (err) {
    console.error("Error in /api/generate-diagram:", err);
    const fallbackSvg = generateProceduralExamSvg(
      req.body?.prompt,
      req.body?.targetContextText || req.body?.questionText,
      req.body?.questionOptions || [],
      req.body?.questionExplanation || "",
      req.body?.targetType || "question",
      req.body?.optionIndex
    );
    const dataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(fallbackSvg)}`;
    return res.json({
      success: true,
      svg: fallbackSvg,
      imageUrl: dataUrl,
      prompt: req.body?.prompt || "",
      targetType: req.body?.targetType || "question",
      mode: "fallback",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  }
}
async function handleAiEditTest(req, res) {
  const { test, prompt, targetScope = "all", questionIndex = 0 } = req.body;
  if (!test || !prompt) {
    return res.status(400).json({ error: "Missing required test or prompt data" });
  }
  try {
    const ai = getAiClient2();
    const scopeDesc = targetScope === "current" ? `ONLY modify Question #${questionIndex + 1} (keep all other questions intact unless the user explicitly requests otherwise).` : `Apply modifications across the entire assessment as requested.`;
    const promptText = `You are an expert mathematics educator and exam builder AI assistant.
You are tasked with editing and updating an existing Math Test based on the user's specific request.

USER PROMPT:
"${prompt}"

TARGET SCOPE:
${scopeDesc}

CURRENT TEST JSON:
${JSON.stringify(test, null, 2)}

INSTRUCTIONS:
1. Accurately apply the user's requested modifications:
   - ADDING QUESTIONS: If requested, generate and insert new question(s) with clean LaTeX formulas, MCQ options, correct answer, and step-by-step explanation.
   - DELETING QUESTIONS: If requested to delete or remove question(s) (e.g. "delete question 2", "remove Q3"), remove those items from the "questions" array.
   - MODIFYING / REWRITING QUESTIONS: If requested to modify a specific question (e.g. "make Q1 harder", "change Q2 options", "rewrite Q3"), update its text, options, correctAnswer, type, hint, or explanation.
   - IMAGE / DIAGRAM SUPPORT: If requested to add, generate, or attach an image or diagram to a question (e.g. "add diagram to Q1", "generate graph for question 2"), set the "imageUrl" property on that question to a valid vector SVG Data URI (data:image/svg+xml;charset=utf-8,...) or image URL. If asked to remove a diagram, set "imageUrl" to null.
2. Always ensure mathematical rigor and proper LaTeX syntax (use single dollars $...$ for inline math, $$...$$ for block formulas).
3. If questions are MCQ, ensure 4 unique options and that "correctAnswer" matches one of the options.
4. DO NOT add tags like "(AI Updated)", "*(AI Updated)*", or "(Updated)" to question texts, titles, or explanations. Keep text clean of artificial tags.
5. ${buildCanonicalAiAuthoringPrompt("json")}
6. Output a clean, valid JSON object matching the MathTest schema:
{
  "title": "...",
  "description": "...",
  "topic": "...",
  "difficulty": "Easy|Medium|Hard",
  "timeLimitMinutes": 15,
  "passingScorePercentage": 60,
  "questions": [
    {
      "id": "...",
      "text": "...",
      "type": "mcq",
      "options": ["A", "B", "C", "D"],
      "correctAnswer": "...",
      "explanation": "...",
      "points": 1,
      "imageUrl": "data:image/svg+xml;charset=utf-8,..."
    }
  ],
  "changeSummary": "Concise 1-sentence summary of what was changed."
}

Return ONLY raw JSON without markdown fences.`;
    let responseText = "";
    try {
      const response = await generateWithFallback2(ai, {
        contents: promptText,
        config: {
          responseMimeType: "application/json",
          maxOutputTokens: 4096,
          temperature: 0.2
        }
      });
      responseText = response?.text || "";
    } catch (genErr) {
      console.log("AI Edit Test using intelligent fallback transformation engine (quota/rate limit):", genErr?.status || "429");
    }
    const parsed = cleanAndParseJson2(responseText);
    let parsedTest = parsed;
    if (parsed && typeof parsed === "object") {
      if (parsed.test && typeof parsed.test === "object") {
        parsedTest = parsed.test;
      } else if (parsed.mathTest && typeof parsed.mathTest === "object") {
        parsedTest = parsed.mathTest;
      } else if (parsed.assessment && typeof parsed.assessment === "object") {
        parsedTest = parsed.assessment;
      } else if (Array.isArray(parsed)) {
        parsedTest = { ...test, questions: parsed };
      }
    }
    if (parsedTest && Array.isArray(parsedTest.questions) && parsedTest.questions.length > 0) {
      const rawPrompt = (prompt || "").trim();
      const lowerP = rawPrompt.toLowerCase();
      if (lowerP.includes("diagram") || lowerP.includes("image") || lowerP.includes("graph") || lowerP.includes("figure") || lowerP.includes("plot")) {
        const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
        const targetIndices = qMatch ? [parseInt(qMatch[1], 10) - 1] : targetScope === "current" ? [questionIndex] : parsedTest.questions.map((_, idx) => idx);
        for (const idx of targetIndices) {
          if (parsedTest.questions[idx]) {
            if (lowerP.includes("remove") || lowerP.includes("delete")) {
              if (lowerP.includes("solution") || lowerP.includes("explanation")) {
                delete parsedTest.questions[idx].explanationImageUrl;
              } else if (lowerP.includes("option")) {
                delete parsedTest.questions[idx].optionImages;
              } else {
                delete parsedTest.questions[idx].imageUrl;
                delete parsedTest.questions[idx].imageWidth;
                if (parsedTest.questions[idx].paperLayout) {
                  delete parsedTest.questions[idx].paperLayout.imageUrl;
                  delete parsedTest.questions[idx].paperLayout.imageWidth;
                }
              }
            } else {
              await attachDiagramsToQuestion(ai, parsedTest.questions[idx], rawPrompt);
            }
          }
        }
      }
      const changeSummary = parsed?.changeSummary || parsedTest?.changeSummary || `Updated assessment based on: "${prompt.slice(0, 60)}"`;
      delete parsedTest.changeSummary;
      if (parsed) delete parsed.changeSummary;
      try {
        parsedTest.testCode = formatTestToText(parsedTest);
      } catch {
      }
      return res.json({ test: parsedTest, changeSummary });
    }
    throw new Error("Invalid format or no Gemini API response received");
  } catch (err) {
    console.log("AI Test edit using intelligent fallback transformation:", err?.message || "fallback");
    const modifiedTest = JSON.parse(JSON.stringify(test));
    const rawPrompt = (prompt || "").trim();
    const lowerP = rawPrompt.toLowerCase();
    let summary = "Applied requested modifications to assessment.";
    if (lowerP.includes("title") || lowerP.includes("rename")) {
      const newTitle = rawPrompt.replace(/change title to|set title to|rename to|title/gi, "").trim();
      if (newTitle) {
        modifiedTest.title = newTitle;
        summary = `Updated assessment title to "${newTitle}".`;
      }
    }
    if (lowerP.includes("hard") || lowerP.includes("difficult") || lowerP.includes("advance")) {
      modifiedTest.difficulty = "Hard";
      summary = "Updated assessment difficulty level to Hard.";
    } else if (lowerP.includes("easy") || lowerP.includes("beginner")) {
      modifiedTest.difficulty = "Easy";
      summary = "Updated assessment difficulty level to Easy.";
    }
    if (lowerP.includes("explain") || lowerP.includes("explanation") || lowerP.includes("step")) {
      modifiedTest.questions = modifiedTest.questions.map((q) => ({
        ...q,
        explanation: q.explanation && q.explanation.length > 25 ? q.explanation : `Step 1: Identify key variables in $${q.text.slice(0, 30)}...$. Step 2: Apply fundamental principles of ${modifiedTest.topic || "Mathematics"}. Step 3: Verified correct answer is $${q.correctAnswer || "Answer"}$.`
      }));
      summary = "Added detailed step-by-step mathematical explanations to questions.";
    }
    if (lowerP.includes("delete") || lowerP.includes("remove")) {
      const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
      if (qMatch) {
        const qIdx = parseInt(qMatch[1], 10) - 1;
        if (modifiedTest.questions && modifiedTest.questions[qIdx]) {
          modifiedTest.questions.splice(qIdx, 1);
          summary = `Deleted Question #${qIdx + 1} from assessment.`;
        }
      } else if (targetScope === "current" && modifiedTest.questions && modifiedTest.questions[questionIndex]) {
        modifiedTest.questions.splice(questionIndex, 1);
        summary = `Deleted Question #${questionIndex + 1} from assessment.`;
      }
    }
    if (lowerP.includes("add") || lowerP.includes("new question") || lowerP.includes("insert") || lowerP.includes("+1") || lowerP.includes("+2")) {
      const afterMatch = lowerP.match(/after\s*(?:question|q)\s*#?([0-9]+)/i);
      let insertIdx = afterMatch ? parseInt(afterMatch[1], 10) : modifiedTest.questions.length;
      if (isNaN(insertIdx) || insertIdx < 0) insertIdx = modifiedTest.questions.length;
      const newCount = lowerP.includes("2") || lowerP.includes("+2") ? 2 : 1;
      for (let i = 0; i < newCount; i++) {
        const newQ = generateDynamicQuestionFromPrompt(rawPrompt, modifiedTest.questions.length + i, modifiedTest.topic || "Mathematics");
        modifiedTest.questions.splice(insertIdx + i, 0, newQ);
      }
      summary = `Added ${newCount} new high-yield question${newCount > 1 ? "s" : ""} to the test based on your prompt.`;
    }
    if (lowerP.includes("image") || lowerP.includes("diagram") || lowerP.includes("graph") || lowerP.includes("figure") || lowerP.includes("plot")) {
      const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
      const qIdx = qMatch ? parseInt(qMatch[1], 10) - 1 : targetScope === "current" ? questionIndex : 0;
      if (modifiedTest.questions && modifiedTest.questions[qIdx]) {
        if (lowerP.includes("remove") || lowerP.includes("delete")) {
          if (lowerP.includes("solution") || lowerP.includes("explanation")) {
            delete modifiedTest.questions[qIdx].explanationImageUrl;
          } else if (lowerP.includes("option")) {
            delete modifiedTest.questions[qIdx].optionImages;
          } else {
            delete modifiedTest.questions[qIdx].imageUrl;
            delete modifiedTest.questions[qIdx].imageWidth;
            if (modifiedTest.questions[qIdx].paperLayout) {
              delete modifiedTest.questions[qIdx].paperLayout.imageUrl;
              delete modifiedTest.questions[qIdx].paperLayout.imageWidth;
            }
          }
          summary = `Removed diagram from Question #${qIdx + 1}.`;
        } else {
          await attachDiagramsToQuestion(null, modifiedTest.questions[qIdx], rawPrompt);
          summary = `Generated vector mathematical diagram for Question #${qIdx + 1}.`;
        }
      }
    }
    if (lowerP.includes("latex") || lowerP.includes("formula") || lowerP.includes("math")) {
      modifiedTest.questions = modifiedTest.questions.map((q) => {
        let text = q.text || "";
        if (!text.includes("$")) {
          text = text.replace(/([0-9a-zA-Z\+\-\*\/\^\=\(\)]+)/g, "$$1$");
        }
        return { ...q, text };
      });
      summary = "Ensured all questions use clean, valid LaTeX math equations.";
    }
    const isDiagramReq = lowerP.includes("diagram") || lowerP.includes("image") || lowerP.includes("graph") || lowerP.includes("figure") || lowerP.includes("plot");
    if (!isDiagramReq) {
      const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
      if (qMatch) {
        const qIdx = parseInt(qMatch[1], 10) - 1;
        if (modifiedTest.questions && modifiedTest.questions[qIdx]) {
          const updatedQ = generateDynamicQuestionFromPrompt(rawPrompt, qIdx, modifiedTest.topic || "Mathematics");
          if (modifiedTest.questions[qIdx].imageUrl && !lowerP.includes("remove")) {
            updatedQ.imageUrl = modifiedTest.questions[qIdx].imageUrl;
          }
          if (modifiedTest.questions[qIdx].explanationImageUrl) {
            updatedQ.explanationImageUrl = modifiedTest.questions[qIdx].explanationImageUrl;
          }
          if (modifiedTest.questions[qIdx].optionImages) {
            updatedQ.optionImages = modifiedTest.questions[qIdx].optionImages;
          }
          modifiedTest.questions[qIdx] = updatedQ;
          if (!summary.startsWith("Deleted") && !summary.startsWith("Added") && !summary.startsWith("Generated") && !summary.startsWith("Removed")) {
            summary = `Updated Question #${qIdx + 1} based on prompt: "${rawPrompt.slice(0, 40)}"`;
          }
        }
      } else if (targetScope === "current" && modifiedTest.questions && modifiedTest.questions[questionIndex]) {
        const updatedQ = generateDynamicQuestionFromPrompt(rawPrompt, questionIndex, modifiedTest.topic || "Mathematics");
        if (modifiedTest.questions[questionIndex].imageUrl && !lowerP.includes("remove")) {
          updatedQ.imageUrl = modifiedTest.questions[questionIndex].imageUrl;
        }
        if (modifiedTest.questions[questionIndex].explanationImageUrl) {
          updatedQ.explanationImageUrl = modifiedTest.questions[questionIndex].explanationImageUrl;
        }
        if (modifiedTest.questions[questionIndex].optionImages) {
          updatedQ.optionImages = modifiedTest.questions[questionIndex].optionImages;
        }
        modifiedTest.questions[questionIndex] = updatedQ;
        if (!summary.startsWith("Deleted") && !summary.startsWith("Added") && !summary.startsWith("Generated") && !summary.startsWith("Removed")) {
          summary = `Updated Question #${questionIndex + 1} based on prompt: "${rawPrompt.slice(0, 40)}"`;
        }
      }
    }
    if (summary === "Applied requested modifications to assessment.") {
      if (modifiedTest.questions && modifiedTest.questions.length > 0) {
        modifiedTest.questions[0].explanation = `Updated explanation: Detailed analysis for prompt "${rawPrompt.slice(0, 40)}...". Verified result: $${modifiedTest.questions[0].correctAnswer}$.`;
      }
      summary = `Updated test assessment based on prompt: "${rawPrompt.slice(0, 50)}"`;
    }
    try {
      modifiedTest.testCode = formatTestToText(modifiedTest);
    } catch {
    }
    return res.json({ test: modifiedTest, changeSummary: summary });
  }
}

// server/routes/ai/test.ts
var router7 = Router7();
router7.post("/generate-diagram", handleGenerateDiagram);
router7.post("/ai-edit-test", handleAiEditTest);
router7.post("/explain-math-question", async (req, res) => {
  try {
    const { questionText, options, userAnswer, correctAnswer, explanation } = req.body || {};
    if (!questionText) {
      return res.status(400).json({ error: "Missing questionText parameter" });
    }
    const ai = getAiClient();
    const prompt = `You are an expert mathematics educator and tutor. A student just finished a practice exam question and requested a detailed, step-by-step mathematical explanation.

QUESTION:
${questionText}

${Array.isArray(options) && options.length > 0 ? `OPTIONS:
${options.map((opt, i) => `(${String.fromCharCode(65 + i)}) ${opt}`).join("\n")}
` : ""}
STUDENT'S ANSWER: ${userAnswer || "Unattempted"}
CORRECT ANSWER: ${correctAnswer || "Not provided"}
${explanation ? `REFERENCE SOLUTION:
${explanation}
` : ""}

INSTRUCTIONS:
1. Explain step-by-step why the correct answer is right using clear mathematical derivation and LaTeX notation ($...$ inline, $$...$$ display).
2. If the student selected an incorrect option or left it unattempted, briefly explain why common pitfalls lead to that mistake.
3. Provide a helpful formula or quick tip to solve similar problems in future tests.
4. Keep the tone encouraging, structured, and easy to read.`;
    const response = await generateWithFallback(ai, {
      contents: [{ role: "user", parts: [{ text: prompt }] }]
    });
    const explanationText = response?.text || response?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (explanationText) {
      return res.json({ explanation: explanationText });
    }
    return res.json({
      explanation: `**Correct Answer:** \`${correctAnswer}\`

**Step-by-Step Explanation:**
${explanation || "Review the core definitions and formulas for this question."}`
    });
  } catch (err) {
    console.error("Error in /api/explain-math-question:", err);
    const fallback = req.body?.explanation || `**Correct Answer:** \`${req.body?.correctAnswer || "N/A"}\`

Apply foundational theorems and identities to verify this solution.`;
    return res.json({ explanation: fallback });
  }
});
var test_default = router7;

// server/routes/ai/index.ts
var router8 = Router8();
router8.use("/notes", notes_default);
router8.use("/chatbot", chatbot_default);
router8.use("/image", image_default);
router8.use("/test", test_default);
var ai_default = router8;

// server/routes/videoMetadata.ts
import { Router as Router9 } from "express";
var router9 = Router9();
var OBFUSCATION_SALT = "EDUPULSE_SECURE_TOKEN_v1";
function extractYouTubeId(urlOrId) {
  if (!urlOrId || typeof urlOrId !== "string") return null;
  const trimmed = urlOrId.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/|live\/))([a-zA-Z0-9_-]{11})/i
  );
  return match ? match[1] : null;
}
function obfuscateToken(rawId) {
  try {
    const encoded = encodeURIComponent(rawId);
    let output = "";
    for (let i = 0; i < encoded.length; i++) {
      const charCode = encoded.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length);
      output += String.fromCharCode(charCode);
    }
    return Buffer.from(output, "latin1").toString("base64");
  } catch {
    return Buffer.from(rawId).toString("base64");
  }
}
function deobfuscateToken(token) {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("latin1");
    let output = "";
    for (let i = 0; i < decoded.length; i++) {
      const charCode = decoded.charCodeAt(i) ^ OBFUSCATION_SALT.charCodeAt(i % OBFUSCATION_SALT.length);
      output += String.fromCharCode(charCode);
    }
    const candidate = decodeURIComponent(output).trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
    const match = candidate.match(/[a-zA-Z0-9_-]{11}/);
    if (match) return match[0];
  } catch {
  }
  try {
    const plain = Buffer.from(trimmed, "base64").toString("utf-8").trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(plain)) return plain;
  } catch {
  }
  return null;
}
function decodeHtmlEntities(str) {
  if (!str) return "";
  return str.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&ndash;/g, "\u2013").replace(/&mdash;/g, "\u2014").replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10))).replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
function parseDurationSeconds(html) {
  const lenMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
  if (lenMatch && lenMatch[1]) {
    const s = parseInt(lenMatch[1], 10);
    if (!isNaN(s) && s > 0) return s;
  }
  const isoMatch = html.match(/itemprop=["']duration["']\s+content=["']PT([^"']+)["']/i);
  if (isoMatch && isoMatch[1]) {
    const m = isoMatch[1].match(/(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
    if (m) {
      const h = parseInt(m[1] || "0", 10);
      const min = parseInt(m[2] || "0", 10);
      const s = parseInt(m[3] || "0", 10);
      const total = h * 3600 + min * 60 + s;
      if (total > 0) return total;
    }
  }
  const approxMatch = html.match(/"approxDurationMs"\s*:\s*"(\d+)"/);
  if (approxMatch && approxMatch[1]) {
    const ms = parseInt(approxMatch[1], 10);
    if (!isNaN(ms) && ms > 0) return Math.round(ms / 1e3);
  }
  return 0;
}
async function handleMetadataRequest(rawInput, res) {
  if (!rawInput) {
    return res.status(400).json({ success: false, error: "Missing video input" });
  }
  let videoId = deobfuscateToken(rawInput) || extractYouTubeId(rawInput);
  if (!videoId) {
    return res.status(400).json({ success: false, error: "Invalid video identifier" });
  }
  const token = obfuscateToken(videoId);
  const cloakedThumbnailUrl = `/api/video-thumbnail?token=${encodeURIComponent(token)}`;
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  try {
    try {
      const innertubeRes = await fetch("https://www.youtube.com/youtubei/v1/player", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: "WEB",
              clientVersion: "2.20240101.00.00"
            }
          }
        })
      });
      if (innertubeRes.ok) {
        const itData = await innertubeRes.json();
        const details = itData?.videoDetails;
        if (details && details.title) {
          const durationSeconds2 = parseInt(details.lengthSeconds || "0", 10);
          const durationMinutes2 = durationSeconds2 > 0 ? Math.max(1, Math.round(durationSeconds2 / 60)) : 30;
          return res.json({
            success: true,
            title: decodeHtmlEntities(details.title),
            durationMinutes: durationMinutes2,
            durationSeconds: durationSeconds2,
            thumbnailUrl: cloakedThumbnailUrl,
            rawThumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            author: details.author || "",
            token
          });
        }
      }
    } catch (itErr) {
      console.warn("InnerTube API lookup failed, falling back to HTML inspection:", itErr);
    }
    const ytRes = await fetch(ytUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9"
      }
    });
    if (!ytRes.ok) {
      try {
        const oembedRes = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(ytUrl)}&format=json`);
        if (oembedRes.ok) {
          const data = await oembedRes.json();
          return res.json({
            success: true,
            title: decodeHtmlEntities(data.title || "Lecture Video"),
            durationMinutes: 30,
            durationSeconds: 1800,
            thumbnailUrl: cloakedThumbnailUrl,
            rawThumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            author: data.author_name || "",
            token
          });
        }
      } catch {
      }
      return res.status(502).json({ success: false, error: "Failed to fetch video details" });
    }
    const html = await ytRes.text();
    let rawTitle = "";
    const metaTitle = html.match(/<meta\s+name=["']title["']\s+content=["']([^"']+)["']/i);
    if (metaTitle && metaTitle[1]) {
      rawTitle = metaTitle[1];
    } else {
      const pageTitle = html.match(/<title>([^<]+?)(?:\s*-\s*YouTube)?<\/title>/i);
      if (pageTitle && pageTitle[1]) {
        rawTitle = pageTitle[1];
      }
    }
    const cleanTitle = decodeHtmlEntities(rawTitle.trim()) || "Lecture Video";
    const durationSeconds = parseDurationSeconds(html);
    const durationMinutes = durationSeconds > 0 ? Math.max(1, Math.round(durationSeconds / 60)) : 30;
    return res.json({
      success: true,
      title: cleanTitle,
      durationMinutes,
      durationSeconds,
      thumbnailUrl: cloakedThumbnailUrl,
      rawThumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      token
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err?.message || "Internal server error" });
  }
}
router9.post("/", async (req, res) => {
  const rawInput = req.body?.token || req.body?.url || req.body?.id || "";
  await handleMetadataRequest(rawInput, res);
});
router9.get("/", async (req, res) => {
  const rawInput = req.query?.token || req.query?.url || req.query?.id || "";
  await handleMetadataRequest(rawInput, res);
});
var videoMetadata_default = router9;

// server/routes/videoThumbnail.ts
import { Router as Router10 } from "express";
var router10 = Router10();
var OBFUSCATION_SALT2 = "EDUPULSE_SECURE_TOKEN_v1";
function deobfuscateVideoKey(token) {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("latin1");
    let output = "";
    for (let i = 0; i < decoded.length; i++) {
      const charCode = decoded.charCodeAt(i) ^ OBFUSCATION_SALT2.charCodeAt(i % OBFUSCATION_SALT2.length);
      output += String.fromCharCode(charCode);
    }
    const candidate = decodeURIComponent(output).trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
    const match = candidate.match(/[a-zA-Z0-9_-]{11}/);
    if (match) return match[0];
  } catch {
  }
  try {
    const plain = Buffer.from(trimmed, "base64").toString("utf-8").trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(plain)) return plain;
  } catch {
  }
  return null;
}
var thumbnailCache = /* @__PURE__ */ new Map();
router10.get("/", async (req, res) => {
  try {
    const rawToken = req.query.token || req.query.id || "";
    if (!rawToken) {
      return res.status(400).send("Missing token");
    }
    const videoId = deobfuscateVideoKey(rawToken);
    if (!videoId) {
      return res.status(404).send("Invalid video token");
    }
    const quality = req.query.quality || "hq";
    let filename = "hqdefault.jpg";
    if (quality === "maxres") filename = "maxresdefault.jpg";
    else if (quality === "sd") filename = "sddefault.jpg";
    const cacheKey = `${videoId}_${filename}`;
    if (thumbnailCache.has(cacheKey)) {
      const cached = thumbnailCache.get(cacheKey);
      res.setHeader("Content-Type", cached.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400, immutable");
      return res.send(cached.buffer);
    }
    const ytUrl = `https://img.youtube.com/vi/${videoId}/${filename}`;
    let ytRes = await fetch(ytUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
      }
    });
    if (!ytRes.ok && filename !== "hqdefault.jpg") {
      ytRes = await fetch(`https://img.youtube.com/vi/${videoId}/hqdefault.jpg`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        }
      });
    }
    if (!ytRes.ok) {
      return res.status(404).send("Thumbnail not found");
    }
    const arrayBuffer = await ytRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const contentType = ytRes.headers.get("content-type") || "image/jpeg";
    if (thumbnailCache.size > 250) {
      const firstKey = thumbnailCache.keys().next().value;
      if (firstKey) thumbnailCache.delete(firstKey);
    }
    thumbnailCache.set(cacheKey, { buffer, contentType });
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=86400, immutable");
    return res.send(buffer);
  } catch (err) {
    return res.status(500).send("Failed to stream thumbnail");
  }
});
var videoThumbnail_default = router10;

// server/routes/live.ts
import { Router as Router11 } from "express";
import { WebSocketServer } from "ws";
import crypto3 from "crypto";

// server/lib/firebaseAuth.ts
import crypto2 from "crypto";
var FIREBASE_PROJECT_ID_DEFAULT = process.env.FIREBASE_PROJECT_ID || "mock-math-test";
var GOOGLE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
var DEFAULT_ADMIN_EMAILS = ["sanju3456k@gmail.com"];
var cachedKeys = /* @__PURE__ */ new Map();
var cacheExpiresAt = 0;
function decodeJwtPart(part) {
  try {
    const json = Buffer.from(part, "base64url").toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}
async function getGooglePublicKey(kid) {
  const now = Date.now();
  if (now < cacheExpiresAt && cachedKeys.has(kid)) {
    return cachedKeys.get(kid) || null;
  }
  try {
    const res = await fetch(GOOGLE_JWKS_URL);
    if (!res.ok) return cachedKeys.get(kid) || null;
    const cc = res.headers.get("Cache-Control") || "";
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const ttlSeconds = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
    const data = await res.json();
    const nextMap = /* @__PURE__ */ new Map();
    for (const jwk of data.keys || []) {
      if (!jwk.kid || jwk.kty !== "RSA") continue;
      const keyObj = crypto2.createPublicKey({
        key: { kty: "RSA", n: jwk.n, e: jwk.e },
        format: "jwk"
      });
      nextMap.set(jwk.kid, keyObj);
    }
    cachedKeys = nextMap;
    cacheExpiresAt = now + ttlSeconds * 1e3;
    return cachedKeys.get(kid) || null;
  } catch {
    return cachedKeys.get(kid) || null;
  }
}
async function verifyFirebaseToken(token, projectId = FIREBASE_PROJECT_ID_DEFAULT) {
  const trimmed = String(token || "").trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart(headerB64);
  const payload = decodeJwtPart(payloadB64);
  const isEmulatorToken = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST) && header.alg === "none";
  if (!header || !payload) return null;
  if (!isEmulatorToken && (header.alg !== "RS256" || !header.kid)) return null;
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (!payload.sub || typeof payload.sub !== "string") return null;
  const nowSec = Math.floor(Date.now() / 1e3);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;
  const provider = payload.firebase?.sign_in_provider || null;
  if (provider === "anonymous") return null;
  if (!isEmulatorToken) {
    const publicKey = await getGooglePublicKey(header.kid);
    if (!publicKey) return null;
    const sigBuf = Buffer.from(sigB64, "base64url");
    const isValid = crypto2.verify(
      "RSA-SHA256",
      Buffer.from(`${headerB64}.${payloadB64}`),
      publicKey,
      sigBuf
    );
    if (!isValid) return null;
  }
  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email.toLowerCase().trim() : null,
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === "string" ? payload.name.trim() : null,
    signInProvider: provider
  };
}
function resolveUserRole(user) {
  if (!user.email || !user.emailVerified) return "student";
  const allowlist = new Set(DEFAULT_ADMIN_EMAILS);
  const extra = process.env.ADMIN_EMAILS || "";
  for (const item of extra.split(",")) {
    const normalized = item.trim().toLowerCase();
    if (normalized) allowlist.add(normalized);
  }
  return allowlist.has(user.email) ? "admin" : "student";
}
function isOriginAllowed(origin) {
  if (!origin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  if (origin === "https://localhost" || origin === "capacitor://localhost") return true;
  const allowed = /* @__PURE__ */ new Set([
    "https://mock-math-test.web.app",
    "https://mock-math-test.firebaseapp.com",
    "https://labselevate.vercel.app"
  ]);
  const extra = process.env.ALLOWED_ORIGINS || "";
  for (const item of extra.split(",")) {
    const normalized = item.trim().replace(/\/+$/, "");
    if (normalized) allowed.add(normalized);
  }
  return allowed.has(origin.replace(/\/+$/, ""));
}

// server/routes/live.ts
var OBFUSCATION_SALT3 = "EDUPULSE_SECURE_TOKEN_v1";
var LIVE_AES_KEY = crypto3.createHash("sha256").update("EDUPULSE_LIVE_AES256_KEY_v2").digest();
function encryptLiveVideoPayload(plainText) {
  const iv = crypto3.randomBytes(12);
  const cipher = crypto3.createCipheriv("aes-256-gcm", LIVE_AES_KEY, iv);
  const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc_v2:${Buffer.concat([iv, enc, tag]).toString("base64")}`;
}
function decryptLiveVideoPayload(token) {
  const trimmed = String(token || "").trim();
  if (!trimmed.startsWith("enc_v2:")) return trimmed;
  try {
    const buf = Buffer.from(trimmed.slice(7), "base64");
    if (buf.length <= 28) return "";
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(buf.length - 16);
    const enc = buf.subarray(12, buf.length - 16);
    const decipher = crypto3.createDecipheriv("aes-256-gcm", LIVE_AES_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}
function extractYouTubeId2(urlOrId) {
  if (!urlOrId) return null;
  const trimmed = String(urlOrId).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const directIdWithParams = trimmed.match(/^([a-zA-Z0-9_-]{11})(?:[?&#].*)?$/);
  if (directIdWithParams && directIdWithParams[1]) return directIdWithParams[1];
  const regExp = /(?:youtube\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|live|shorts)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
  const match = trimmed.match(regExp);
  return match && match[1] ? match[1] : null;
}
function deobfuscateVideoKey2(encryptedKey) {
  const trimmed = String(encryptedKey || "").trim();
  if (!trimmed) return "";
  const direct = extractYouTubeId2(trimmed);
  if (direct) return direct;
  try {
    const decoded = Buffer.from(trimmed, "base64").toString("binary");
    let xorStr = "";
    for (let i = 0; i < decoded.length; i++) {
      const charCode = decoded.charCodeAt(i) ^ OBFUSCATION_SALT3.charCodeAt(i % OBFUSCATION_SALT3.length);
      xorStr += String.fromCharCode(charCode);
    }
    const id = extractYouTubeId2(decodeURIComponent(xorStr));
    return id || extractYouTubeId2(decoded) || "";
  } catch {
    return "";
  }
}
var activeLiveClasses = /* @__PURE__ */ new Map();
var roomClients = /* @__PURE__ */ new Map();
function addClientToRoom(roomId, ws) {
  let clients = roomClients.get(roomId);
  if (!clients) {
    clients = /* @__PURE__ */ new Set();
    roomClients.set(roomId, clients);
  }
  clients.add(ws);
}
function removeClientFromAllRooms(ws) {
  for (const [roomId, clients] of roomClients.entries()) {
    clients.delete(ws);
    if (clients.size === 0) {
      roomClients.delete(roomId);
    }
  }
}
function broadcastToRoom(roomId, payload) {
  const clients = roomClients.get(roomId);
  if (!clients) return;
  const data = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === 1) {
      client.send(data);
    }
  }
}
function sanitizeSessionForClient(session) {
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
    targetChapterIds: session.targetChapterIds
  };
}
function appendChatMessage(session, msg) {
  if (session.seenMessageIds.has(msg.id)) return false;
  session.seenMessageIds.add(msg.id);
  session.messages.push(msg);
  if (session.messages.length > 250) {
    const removed = session.messages.shift();
    if (removed) session.seenMessageIds.delete(removed.id);
  }
  broadcastToRoom(session.id, {
    type: "chat_message",
    message: msg
  });
  return true;
}
var liveRouter = Router11();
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
async function requireSignedInUser(req, res, next) {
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
function requireAdminRole(req, res, next) {
  if (req.verifiedRole !== "admin") {
    return res.status(403).json({ error: "Admin privileges required." });
  }
  return next();
}
liveRouter.get("/health", (_req, res) => {
  res.json({
    ok: true,
    activeLiveCount: activeLiveClasses.size
  });
});
liveRouter.get("/thumb", async (req, res) => {
  const token = String(req.query.t || "").trim();
  if (!token) return res.status(400).json({ error: "Missing token." });
  const raw = token.startsWith("enc_v2:") ? decryptLiveVideoPayload(token) : deobfuscateVideoKey2(token);
  const videoId = extractYouTubeId2(raw);
  if (!videoId) return res.status(404).json({ error: "Invalid thumbnail token." });
  try {
    let ytImg = null;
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
liveRouter.post("/start", requireSignedInUser, requireAdminRole, async (req, res) => {
  const { title, description, youtubeUrl, encryptedPayload, batchIds, instructorName, autoSaveAsLecture, targetChapterIds: rawTargets } = req.body || {};
  const targetChapterIds = {};
  if (rawTargets && typeof rawTargets === "object" && !Array.isArray(rawTargets)) {
    for (const [bId, chId] of Object.entries(rawTargets)) {
      if (typeof bId === "string" && typeof chId === "string" && chId.trim()) {
        targetChapterIds[bId] = chId.trim();
      }
    }
  }
  const rawInput = encryptedPayload ? decryptLiveVideoPayload(String(encryptedPayload)) : String(youtubeUrl || "");
  const videoId = extractYouTubeId2(rawInput);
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
  const session = {
    id: liveClassId,
    title: String(title).trim(),
    description: String(description || "Interactive Live Class Session").trim(),
    instructorName: String(instructorName || "Elevate Labs Faculty").trim(),
    batchIds,
    encryptedVideoId: encryptLiveVideoPayload(videoId),
    rawVideoId: videoId,
    thumbnailUrl: `/api/live/${encodeURIComponent(liveClassId)}/thumbnail`,
    startedAt: (/* @__PURE__ */ new Date()).toISOString(),
    isLive: true,
    ytChatSyncStatus: "no_api_key",
    autoSaveAsLecture: autoSaveAsLecture !== false,
    targetChapterIds,
    messages: [],
    seenMessageIds: /* @__PURE__ */ new Set()
  };
  activeLiveClasses.set(liveClassId, session);
  appendChatMessage(session, {
    id: `sys_${Date.now()}`,
    liveClassId,
    senderName: session.instructorName,
    senderRole: "admin",
    message: `Live class "${session.title}" has started! Ask your doubts in the chat below.`,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    source: "app"
  });
  const clientSession = sanitizeSessionForClient(session);
  broadcastToRoom("global", {
    type: "live_class_started",
    liveClass: clientSession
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
liveRouter.post("/stop", requireSignedInUser, requireAdminRole, (req, res) => {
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
liveRouter.get("/active", async (req, res) => {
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
    const isAllowed = role === "admin" || session.batchIds.some((bid) => enrolledBatchIds.includes(bid));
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
    isChatMuted: Boolean(session.isChatMuted)
  });
});
liveRouter.post("/:id/chat", requireSignedInUser, async (req, res) => {
  const session = activeLiveClasses.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: "Live class not found or ended." });
  }
  const { senderName, clientMsgId, message } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ error: "Message cannot be empty." });
  }
  const user = req.verifiedUser;
  const role = req.verifiedRole === "admin" ? "admin" : "student";
  const fallbackName = user.name || user.email?.split("@")[0] || "Student";
  const msgObj = {
    id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    clientMsgId: typeof clientMsgId === "string" ? clientMsgId : void 0,
    liveClassId: session.id,
    senderId: user.uid,
    senderName: String(senderName || fallbackName).trim().slice(0, 80),
    senderRole: role,
    isGuest: false,
    message: String(message).trim().slice(0, 500),
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    source: "app"
  };
  appendChatMessage(session, msgObj);
  res.status(201).json({ message: msgObj });
});
function deleteSessionChatMessage(session, messageId, requesterId, requesterRole) {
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
    messageId
  });
  return true;
}
liveRouter.delete("/:id/chat/:msgId", requireSignedInUser, (req, res) => {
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
function attachLiveWebSocket(server) {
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
        if (!verifiedUser) return;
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
                isChatMuted: Boolean(session.isChatMuted)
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
          const msgObj = {
            id: `app_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            clientMsgId: typeof data.clientMsgId === "string" ? data.clientMsgId : void 0,
            liveClassId: session.id,
            senderId: verifiedUser.uid,
            senderName: String(data.senderName || verifiedName).trim().slice(0, 80),
            senderRole: verifiedRole,
            isGuest: false,
            message: String(data.message).trim().slice(0, 500),
            timestamp: (/* @__PURE__ */ new Date()).toISOString(),
            source: "app"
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
      }
    });
    ws.on("close", () => {
      removeClientFromAllRooms(ws);
    });
  });
  console.log("\u{1F4E1} Live WebSocket ready at /ws (Authenticated In-App Real-Time Chat Mode)");
}
var live_default = liveRouter;

// server/routes/push.ts
import { Router as Router12 } from "express";
import crypto4 from "crypto";
var router11 = Router12();
var cachedAccessToken = null;
function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      return {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, "\n")
      };
    }
  } catch (err) {
    console.warn("[Push] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:", err);
  }
  return null;
}
function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function getFcmAccessToken(sa) {
  const nowSec = Math.floor(Date.now() / 1e3);
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 6e4) {
    return cachedAccessToken.token;
  }
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      exp: nowSec + 3600,
      iat: nowSec
    })
  );
  const signingInput = `${header}.${claimSet}`;
  const signer = crypto4.createSign("RSA-SHA256");
  signer.update(signingInput);
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const jwt = `${signingInput}.${signature}`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt
    })
  });
  if (!tokenRes.ok) {
    throw new Error(`OAuth token exchange failed (${tokenRes.status}): ${await tokenRes.text()}`);
  }
  const tokenJson = await tokenRes.json();
  cachedAccessToken = {
    token: tokenJson.access_token,
    expiresAt: Date.now() + (tokenJson.expires_in || 3600) * 1e3
  };
  return cachedAccessToken.token;
}
router11.get("/web-config", (_req, res) => {
  const vapidKey = (process.env.FIREBASE_WEB_VAPID_KEY || "").trim() || null;
  res.json({ ok: true, vapidKey });
});
router11.post("/subscribe", async (req, res) => {
  try {
    const sa = getServiceAccount();
    if (!sa) {
      res.json({ ok: false, skipped: true, reason: "FIREBASE_SERVICE_ACCOUNT_JSON not configured" });
      return;
    }
    const { token, topics } = req.body || {};
    if (!token || !Array.isArray(topics) || topics.length === 0) {
      res.status(400).json({ error: "token and topics[] are required" });
      return;
    }
    const accessToken = await getFcmAccessToken(sa);
    const cleanTopics = topics.map((t) => String(t || "").trim().replace(/[^a-zA-Z0-9-_.~%]/g, "_")).filter((t) => t.length > 0).slice(0, 20);
    await Promise.all(
      cleanTopics.map(
        (topic) => fetch("https://iid.googleapis.com/iid/v1:batchAdd", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            access_token_auth: "true"
          },
          body: JSON.stringify({
            to: `/topics/${topic}`,
            registration_tokens: [token]
          })
        })
      )
    );
    res.json({ ok: true, subscribedTopics: cleanTopics });
  } catch (err) {
    console.warn("[Push] Subscribe error:", err?.message || err);
    res.status(500).json({ error: err?.message || "Failed to subscribe token" });
  }
});
router11.post("/send", async (req, res) => {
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
    const { title, body, topic = "all_users", topics, data = {} } = req.body || {};
    if (!title || !body) {
      res.status(400).json({ error: "title and body are required" });
      return;
    }
    const rawTopicList = Array.isArray(topics) && topics.length > 0 ? topics : [topic];
    const cleanTopics = Array.from(
      new Set(
        rawTopicList.map((t) => String(t || "").trim().replace(/[^a-zA-Z0-9-_.~%]/g, "_")).filter((t) => t.length > 0)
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
              Authorization: `Bearer ${accessToken}`
            },
            body: JSON.stringify({
              message: {
                topic: targetTopic,
                notification: {
                  title: cleanTitle,
                  body: cleanBody
                },
                data: stringData,
                android: {
                  priority: "HIGH",
                  notification: {
                    channel_id: "elevate_updates",
                    sound: "default",
                    ...stringData.tagId ? { tag: `elevate-${stringData.tagId}` } : {}
                  }
                },
                webpush: {
                  headers: {
                    Urgency: "high"
                  },
                  notification: {
                    title: cleanTitle,
                    body: cleanBody,
                    icon: "/icon-192.png",
                    badge: "/icon-192.png",
                    ...stringData.tagId ? { tag: `elevate-${stringData.tagId}` } : {}
                  },
                  fcm_options: {
                    link: webLink
                  }
                }
              }
            })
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
  } catch (err) {
    console.warn("[Push] Send error:", err?.message || err);
    res.status(500).json({ error: err?.message || "Failed to send push notification" });
  }
});
var push_default = router11;

// server/middleware/rateLimiter.ts
function createRateLimiter(options) {
  const {
    windowMs,
    max,
    message = "Too many requests. Please slow down and try again shortly."
  } = options;
  const hits = /* @__PURE__ */ new Map();
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [ip, record] of hits.entries()) {
      if (now > record.resetTime) {
        hits.delete(ip);
      }
    }
  }, 3 * 60 * 1e3);
  if (cleanupTimer.unref) {
    cleanupTimer.unref();
  }
  return (req, res, next) => {
    const forwarded = req.headers["x-forwarded-for"];
    const ip = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : Array.isArray(forwarded) ? forwarded[0] : req.socket?.remoteAddress) || "127.0.0.1";
    const now = Date.now();
    let record = hits.get(ip);
    if (!record || now > record.resetTime) {
      record = {
        count: 1,
        resetTime: now + windowMs
      };
      hits.set(ip, record);
    } else {
      record.count += 1;
    }
    const remaining = Math.max(0, max - record.count);
    const retryAfterSec = Math.ceil((record.resetTime - now) / 1e3);
    res.setHeader("X-RateLimit-Limit", max.toString());
    res.setHeader("X-RateLimit-Remaining", remaining.toString());
    res.setHeader("X-RateLimit-Reset", Math.ceil(record.resetTime / 1e3).toString());
    if (record.count > max) {
      res.setHeader("Retry-After", retryAfterSec.toString());
      res.status(429).json({
        error: message,
        retryAfter: retryAfterSec
      });
      return;
    }
    next();
  };
}

// server/routes/index.ts
var router12 = Router13();
var aiRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 60,
  message: "AI service request limit reached. Please wait a minute before making more requests."
});
var generalRateLimiter = createRateLimiter({
  windowMs: 60 * 1e3,
  max: 180,
  message: "Too many requests. Please slow down and try again in a moment."
});
router12.use("/drive", generalRateLimiter, drive_default);
router12.use("/share", generalRateLimiter, share_default);
router12.use("/leaderboard", generalRateLimiter, leaderboard_default);
router12.use("/ai", aiRateLimiter, ai_default);
router12.use("/video-metadata", generalRateLimiter, videoMetadata_default);
router12.use("/video-thumbnail", generalRateLimiter, videoThumbnail_default);
router12.use("/live", generalRateLimiter, live_default);
router12.use("/push", generalRateLimiter, push_default);
router12.use("/", aiRateLimiter, image_default);
router12.use("/ai", aiRateLimiter, notes_default);
router12.use("/gemini/chatbot", aiRateLimiter, chatbot_default);
router12.use("/gemini", aiRateLimiter, chatbot_default);
router12.use("/gemini", aiRateLimiter, notes_default);
router12.use("/chatbot", aiRateLimiter, chatbot_default);
router12.use("/", aiRateLimiter, test_default);
var routes_default = router12;

// server/routes/pwa.ts
import { Router as Router14 } from "express";
import path2 from "path";
var router13 = Router14();
router13.get(["/manifest.webmanifest", "/manifest.json"], (_req, res) => {
  const isWebManifest = _req.path.endsWith(".webmanifest");
  const filePath = path2.join(process.cwd(), isWebManifest ? "public/manifest.webmanifest" : "public/manifest.json");
  res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) {
      res.status(404).end();
    }
  });
});
router13.get("/sw.js", (_req, res) => {
  const filePath = path2.join(process.cwd(), "public/sw.js");
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Service-Worker-Allowed", "/");
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) {
      res.status(404).end();
    }
  });
});
var pwa_default = router13;

// server.ts
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path3.dirname(__filename);
async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3e3;
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: (/* @__PURE__ */ new Date()).toISOString(), service: "Theta Notes Backend" });
  });
  app.get("/api/audit-reports", (_req, res) => {
    const reportsDir = path3.resolve(process.cwd(), "scripts", "synthetic-tester", "reports");
    const readReport = (filename) => {
      try {
        const full = path3.join(reportsDir, filename);
        if (!fs2.existsSync(full)) return null;
        const parsed = JSON.parse(fs2.readFileSync(full, "utf8"));
        if (Array.isArray(parsed.screenshots)) {
          parsed.screenshots = parsed.screenshots.map((s) => ({
            ...s,
            url: `/api/audit-screenshot?file=${encodeURIComponent(path3.basename(String(s.path || "")))}`
          }));
        }
        return parsed;
      } catch {
        return null;
      }
    };
    res.json({
      human: readReport("latest-human.json"),
      turbo: readReport("latest-turbo.json"),
      latest: readReport("latest-audit.json")
    });
  });
  app.get("/api/audit-screenshot", (req, res) => {
    const rawFile = String(req.query.file || "");
    const safeName = path3.basename(rawFile);
    if (!safeName || !safeName.endsWith(".png")) {
      return res.status(400).send("Invalid screenshot file");
    }
    const imgPath = path3.resolve(process.cwd(), "scripts", "synthetic-tester", "reports", "screenshots", safeName);
    if (!fs2.existsSync(imgPath)) {
      return res.status(404).send("Screenshot not found");
    }
    return res.sendFile(imgPath);
  });
  app.use("/api", routes_default);
  app.use("/", pwa_default);
  const katexDistPath = path3.join(process.cwd(), "node_modules", "katex", "dist");
  if (fs2.existsSync(katexDistPath)) {
    app.use("/katex", express.static(katexDistPath));
  }
  const distIndexPath = path3.join(process.cwd(), "dist", "index.html");
  const hasDist = fs2.existsSync(distIndexPath);
  const isProduction = process.env.NODE_ENV === "production" || hasDist && process.env.VITE_DEV !== "true";
  if (!isProduction) {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false
        },
        appType: "spa"
      });
      app.use(vite.middlewares);
      app.use("*", async (req, res, next) => {
        const url = req.originalUrl;
        try {
          const indexHtmlPath = path3.resolve(process.cwd(), "index.html");
          if (fs2.existsSync(indexHtmlPath)) {
            let template = fs2.readFileSync(indexHtmlPath, "utf-8");
            template = await vite.transformIndexHtml(url, template);
            res.status(200).set({ "Content-Type": "text/html" }).end(template);
          } else {
            next();
          }
        } catch (e) {
          vite.ssrFixStacktrace(e);
          next(e);
        }
      });
    } catch (viteErr) {
      console.warn("Vite middleware failed to initialize, falling back to static build:", viteErr);
      const distPath = path3.join(process.cwd(), "dist");
      if (fs2.existsSync(distPath)) {
        app.use(express.static(distPath));
      }
      app.get("*", (_req, res) => {
        const indexPath = path3.join(distPath, "index.html");
        if (fs2.existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(200).send("<!DOCTYPE html><html><head><title>Theta Notes Studio</title></head><body><div id='root'></div></body></html>");
        }
      });
    }
  } else {
    const candidatePaths = [
      path3.join(process.cwd(), "dist"),
      path3.join(process.cwd(), "build"),
      path3.resolve(__dirname, "dist"),
      path3.resolve(__dirname, "build")
    ];
    const distPath = candidatePaths.find((p) => fs2.existsSync(path3.join(p, "index.html"))) || path3.join(process.cwd(), "dist");
    if (fs2.existsSync(distPath)) {
      app.use(express.static(distPath));
    }
    app.get("*", (_req, res) => {
      const indexPath = path3.join(distPath, "index.html");
      if (fs2.existsSync(indexPath)) {
        res.sendFile(indexPath, (err) => {
          if (err && !res.headersSent) {
            res.status(500).send("Error loading app");
          }
        });
      } else {
        res.status(200).send("<!DOCTYPE html><html><head><title>Theta Notes Studio</title></head><body><div id='root'></div></body></html>");
      }
    });
  }
  process.on("uncaughtException", (err) => {
    console.error("Server uncaught exception:", err);
  });
  process.on("unhandledRejection", (reason) => {
    console.error("Server unhandled rejection:", reason);
  });
  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Modular Server running on http://0.0.0.0:${PORT}`);
  });
  attachLiveWebSocket(httpServer);
}
startServer().catch((err) => {
  console.error("Fatal error starting server:", err);
});
