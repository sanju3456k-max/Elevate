import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const hasLocalFlag = args.includes('--local');
const explicitBatchArg = args.find((a) => a.startsWith('--batch='));
const rawEmulatorHost = String(
  process.env.FIRESTORE_EMULATOR_HOST || (hasLocalFlag ? '127.0.0.1:8080' : '')
).trim();
const authEmulatorHost = String(process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099').trim();
const workerUrl = String(process.env.VITE_LIVE_API_URL || 'http://127.0.0.1:8787').trim().replace(/\/+$/, '');

if (
  !rawEmulatorHost ||
  (!rawEmulatorHost.startsWith('127.0.0.1') && !rawEmulatorHost.startsWith('localhost'))
) {
  console.error(
    '❌ Safety Guard: seed-scale-batch.mjs only runs against the local Firestore Emulator (--local or FIRESTORE_EMULATOR_HOST=127.0.0.1:8080).'
  );
  process.exit(1);
}

const rootDir = process.cwd();
const workerDir = path.join(rootDir, 'cloudflare-live-worker');

console.log('1. Applying local Cloudflare D1 migrations...');
try {
  execSync('npx wrangler d1 migrations apply elevate-db --local', {
    cwd: workerDir,
    stdio: 'inherit',
  });
} catch (err) {
  console.warn('⚠️ D1 local migration warning:', err?.message || err);
}

const configPath = path.join(rootDir, 'firebase-applet-config.json');
if (!fs.existsSync(configPath)) {
  console.error('❌ firebase-applet-config.json not found');
  process.exit(1);
}
const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const projectId = fbConfig.projectId || 'mock-math-test';
const apiKey = fbConfig.apiKey || 'fake-api-key';
const baseDocPath = `projects/${projectId}/databases/(default)/documents`;
const emulatorBaseUrl = `http://${rawEmulatorHost}/v1/${baseDocPath}`;

function toFsVal(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsVal) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFsVal(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFsVal(v);
  }
  return fields;
}

async function commitWritesChunked(writes, chunkSize = 200) {
  for (let i = 0; i < writes.length; i += chunkSize) {
    const chunk = writes.slice(i, i + chunkSize);
    const res = await fetch(`${emulatorBaseUrl}:commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({ writes: chunk }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Firestore Emulator commit failed (${res.status}): ${txt}`);
    }
  }
}

async function getMasterAdminIdToken() {
  const fakeIdToken = JSON.stringify({
    sub: 'emu_sanju3456k_gmail_com',
    email: 'sanju3456k@gmail.com',
    email_verified: true,
    name: 'Sanju Kumar (Master Admin)',
  });
  const res = await fetch(
    `http://${authEmulatorHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestUri: 'http://localhost:3000',
        postBody: `id_token=${encodeURIComponent(fakeIdToken)}&providerId=google.com`,
        returnSecureToken: true,
        returnIdpCredential: true,
      }),
    }
  );
  if (!res.ok) return null;
  const json = await res.json();
  return json.idToken || null;
}

async function resolveTargetBatch() {
  if (explicitBatchArg) {
    const id = explicitBatchArg.split('=')[1]?.trim();
    if (id) return { id, title: 'testing' };
  }
  const res = await fetch(`${emulatorBaseUrl}/batches?pageSize=50`, {
    headers: { Authorization: 'Bearer owner' },
  }).catch(() => null);
  if (res?.ok) {
    const json = await res.json();
    const docs = Array.isArray(json.documents) ? json.documents : [];
    const testingDoc = docs.find((d) => {
      const t = String(d?.fields?.title?.stringValue || '').trim().toLowerCase();
      return t === 'testing' || t.includes('testing');
    });
    if (testingDoc) {
      return {
        id: testingDoc.name.split('/').pop(),
        title: testingDoc.fields?.title?.stringValue || 'testing',
      };
    }
  }
  return { id: 'batch_scale_300', title: 'testing' };
}

const targetBatch = await resolveTargetBatch();
const BATCH_ID = targetBatch.id;
console.log(
  `2. Seeding Local Firestore Emulator (${rawEmulatorHost}) batch "${targetBatch.title}" (${BATCH_ID}) with 300 videos, 300 PDFs, and 300 tests (15-20 Qs each)...`
);

const YOUTUBE_POOL = [
  'WUvTyaaNkzM', // Essence of calculus
  'fNk_zzaMoSs', // Vectors
  'aircAruvnKk', // Neural networks
  'rHLEWRxRGiM', // Linear transformations
  'rfscVS0vtbw', // Python full course
  'pTnEG_WGd2Q', // Quantum mechanics
];

const TOTAL_CHAPTERS = 15;
const ITEMS_PER_CHAPTER = 20; // 15 * 20 = 300 videos, 300 PDFs, 300 tests
const TOTAL_TESTS = 300;
const nowIso = new Date().toISOString();

const chapterDocs = [];
const lectureDocs = [];
const testDocs = [];

let videoSeq = 1;
let noteSeq = 1;
let testSeq = 1;

for (let c = 1; c <= TOTAL_CHAPTERS; c++) {
  const chapterId = `ch_scale_${String(c).padStart(2, '0')}`;
  const chapterPdfNotes = [];
  const chapterTestIds = [];

  for (let i = 1; i <= ITEMS_PER_CHAPTER; i++) {
    // 1. Video Lecture (300 total)
    const vIdx = String(videoSeq).padStart(3, '0');
    const ytId = YOUTUBE_POOL[(videoSeq - 1) % YOUTUBE_POOL.length];
    lectureDocs.push({
      id: `vid_scale_${vIdx}`,
      batchId: BATCH_ID,
      chapterId,
      subjectId: 'sub_math_01',
      title: `Lecture ${vIdx} — Module ${c}.${i}`,
      description: `Local scale test lecture ${vIdx} (YouTube: ${ytId})`,
      videoSourceType: 'youtube',
      encryptedVideoId: ytId,
      thumbnailUrl: '',
      durationMinutes: 35 + (videoSeq % 25),
      order: i,
      isFreePreview: i === 1,
      pdfNotes: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    videoSeq++;

    // 2. PDF Note (300 total)
    const nIdx = String(noteSeq).padStart(3, '0');
    const driveFileId = `local_drive_pdf_${nIdx}`;
    chapterPdfNotes.push({
      id: `note_scale_${nIdx}`,
      title: `Study Notes PDF ${nIdx} — Ch ${c}`,
      pdfUrl: `https://drive.google.com/file/d/${driveFileId}/view`,
      driveFileId,
      order: i,
      isFreePreview: i === 1,
    });
    noteSeq++;

    // 3. Mock Test with 15-20 Questions (300 total)
    const tIdx = String(testSeq).padStart(3, '0');
    const tId = `scale_test_${tIdx}`;
    const qCount = 15 + (testSeq % 6); // 15..20 questions
    const questions = [];
    for (let q = 1; q <= qCount; q++) {
      const a = q + c;
      const b = i + 2;
      const correctIdx = (q + testSeq) % 4;
      const opts = [
        `${a * b}`,
        `${a * b + 2}`,
        `${a * b - 1}`,
        `${a + b + 5}`,
      ];
      const correctAns = a * b;
      opts[correctIdx] = `${correctAns}`;
      questions.push({
        id: `${tId}_q${q}`,
        testId: tId,
        text: `Q${q}. Evaluate the expression $${a} \\times ${b}$ for Module ${c}.${i}:`,
        options: opts,
        correctAnswer: correctIdx,
        correctIndex: correctIdx,
        points: 4,
        negativeMarks: 1,
        topic: `Module ${c}`,
        explanation: `Multiplying ${a} by ${b} gives ${correctAns}.`,
      });
    }
    testDocs.push({
      id: tId,
      testId: tId,
      batchId: BATCH_ID,
      chapterId,
      title: `Mock Test ${tIdx} — Ch ${c}.${i} (${qCount} Qs)`,
      topic: `Module ${c}`,
      durationMinutes: 30,
      timeLimitMinutes: 30,
      totalMarks: qCount * 4,
      questionCount: qCount,
      isPublished: true,
      questions,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    chapterTestIds.push(tId);
    testSeq++;
  }

  chapterDocs.push({
    id: chapterId,
    batchId: BATCH_ID,
    subjectId: 'sub_math_01',
    title: `Chapter ${String(c).padStart(2, '0')}: Scale Module ${c}`,
    description: `20 Lectures, 20 PDFs, 20 Mock Tests`,
    order: c,
    testIds: chapterTestIds,
    pdfNotes: chapterPdfNotes,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

// Commit parent batch + beacon + chapters + lectures + tests
const writes = [
  {
    update: {
      name: `${baseDocPath}/batches/${BATCH_ID}`,
      fields: toFsFields({
        id: BATCH_ID,
        title: targetBatch.title,
        description: 'Local scale testing batch: 300 YouTube videos, 300 PDFs, 300 tests (15-20 Qs each)',
        category: 'Mathematics',
        isPublished: true,
        allowGuestAccess: true,
        isPrivateRosterOnly: false,
        workspaceId: 'ws_primary',
        ownerEmail: 'sanju3456k@gmail.com',
        chaptersCount: TOTAL_CHAPTERS,
        videosCount: lectureDocs.length,
        notesCount: 300,
        testsCount: TOTAL_TESTS,
        updatedAt: nowIso,
      }),
    },
  },
  {
    update: {
      name: `${baseDocPath}/master_catalog/batch_catalog_meta`,
      fields: toFsFields({
        lastUpdatedAt: nowIso,
        batchRevisions: { [BATCH_ID]: Date.now() },
      }),
    },
  },
];

for (const ch of chapterDocs) {
  writes.push({
    update: {
      name: `${baseDocPath}/batches/${BATCH_ID}/chapters/${ch.id}`,
      fields: toFsFields(ch),
    },
  });
}
for (const lec of lectureDocs) {
  writes.push({
    update: {
      name: `${baseDocPath}/batches/${BATCH_ID}/lectures/${lec.id}`,
      fields: toFsFields(lec),
    },
  });
}
for (const tst of testDocs) {
  writes.push({
    update: {
      name: `${baseDocPath}/batches/${BATCH_ID}/tests/${tst.id}`,
      fields: toFsFields(tst),
    },
  });
}

await commitWritesChunked(writes, 150);
console.log(`✅ Firestore Emulator seeded: ${chapterDocs.length} chapters, ${lectureDocs.length} lectures, 300 PDFs, ${testDocs.length} tests.`);

// 3. Sync curriculum & directory to local Cloudflare Worker (if running)
const adminToken = await getMasterAdminIdToken().catch(() => null);
if (adminToken) {
  try {
    const currRes = await fetch(`${workerUrl}/api/admin/catalog/batches/${encodeURIComponent(BATCH_ID)}/curriculum`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        chapters: chapterDocs,
        lectures: lectureDocs,
        curriculumRevision: Date.now(),
      }),
    });
    const dirRes = await fetch(`${workerUrl}/api/admin/catalog/batches/directory`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        batches: [{ id: BATCH_ID, title: targetBatch.title, workspaceId: 'ws_primary' }],
      }),
    });
    const manifestTests = testDocs.map((t) => ({
      id: t.id,
      testId: t.testId,
      batchId: t.batchId,
      chapterId: t.chapterId,
      title: t.title,
      topic: t.topic,
      questionCount: t.questionCount,
      timeLimitMinutes: t.timeLimitMinutes,
      durationMinutes: t.durationMinutes,
      totalMarks: t.totalMarks,
      difficulty: 'medium',
      isPublished: true,
      publishedAt: nowIso,
    }));
    const manRes = await fetch(`${workerUrl}/api/catalog/batches/${encodeURIComponent(BATCH_ID)}/manifest`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        workspaceId: 'ws_primary',
        tests: manifestTests,
        catalogRevision: Date.now(),
      }),
    });
    // Also upsert full test questions to D1 catalog_tests in chunks of 25
    let d1TestsOk = 0;
    for (let i = 0; i < testDocs.length; i += 25) {
      const batch = testDocs.slice(i, i + 25);
      const resArr = await Promise.all(
        batch.map((t) =>
          fetch(`${workerUrl}/api/admin/catalog/tests`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${adminToken}`,
            },
            body: JSON.stringify({
              testId: t.id,
              batchId: BATCH_ID,
              workspaceId: 'ws_primary',
              test: t,
              skipManifestInvalidate: true,
            }),
          }).then((r) => r.ok).catch(() => false)
        )
      );
      d1TestsOk += resArr.filter(Boolean).length;
    }
    console.log(
      `✅ Local Cloudflare Worker D1 synced: curriculum=${currRes.status}, directory=${dirRes.status}, manifest=${manRes.status}, d1Tests=${d1TestsOk}/${testDocs.length}`
    );
  } catch (err) {
    console.warn('⚠️ Local Worker sync skipped (is local:stack running?):', err?.message || err);
  }
}

console.log('🎉 Scale seed complete (Zero Cloud Quota).');
process.exit(0);
