import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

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

console.log('2. Seeding local Firebase Firestore Emulator (127.0.0.1:8080)...');
const configPath = path.join(rootDir, 'firebase-applet-config.json');
if (!fs.existsSync(configPath)) {
  console.error('❌ firebase-applet-config.json not found');
  process.exit(1);
}

const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const projectId = fbConfig.projectId;
const apiKey = fbConfig.apiKey || 'fake-api-key';
const authHost = `http://${String(process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099').trim()}`;
const fsHost = `http://${String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').trim()}`;

const fakeIdToken = JSON.stringify({
  sub: 'emu_sanju3456k_gmail_com',
  email: 'sanju3456k@gmail.com',
  email_verified: true,
  name: 'Sanju Kumar (Master Admin)',
});
const authRes = await fetch(
  `${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(apiKey)}`,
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
if (!authRes.ok) {
  throw new Error(`Failed to authenticate master admin in Auth Emulator: ${await authRes.text()}`);
}
const { idToken } = await authRes.json();

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) return { arrayValue: { values: val.map((v) => encodeFsValue(v)) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function seedDoc(docPath, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }
  const mask = Object.keys(data)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  const res = await fetch(
    `${fsHost}/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${docPath}?${mask}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ fields }),
    }
  );
  if (!res.ok) {
    throw new Error(`Firestore seed failed for ${docPath} (${res.status}): ${await res.text()}`);
  }
}

const nowIso = new Date().toISOString();

await seedDoc('test_leaderboards/MASTER_CATALOG', {
  updatedAt: nowIso,
  seededLocally: true,
  batches: [
    {
      id: 'batch-01',
      title: 'Local Load Test Batch',
      subject: 'Mathematics',
      description: 'Seeded locally for zero-quota emulator testing',
    },
  ],
});

await seedDoc('batches/batch-01', {
  id: 'batch-01',
  title: 'Local Load Test Batch',
  tagline: 'Zero-quota local emulator batch',
  description: 'Seeded locally with chapters, lectures, notes, and mock tests',
  category: 'Mathematics',
  price: 499,
  originalPrice: 999,
  isPublished: true,
  allowGuestAccess: false,
  isPrivateRosterOnly: false,
  workspaceId: 'ws_primary',
  ownerEmail: 'sanju3456k@gmail.com',
  updatedAt: nowIso,
});

await seedDoc('batches/batch-01/chapters/chap-local-01', {
  id: 'chap-local-01',
  batchId: 'batch-01',
  subjectId: 'sub_math_01',
  title: 'Chapter 1: Differential Calculus',
  description: 'Local demo chapter with lectures, notes, and test',
  order: 1,
  testIds: ['loadtest_benchmark_exam'],
  pdfNotes: [
    {
      id: 'note-local-chap-01',
      title: 'Calculus Formula Sheet',
      pdfUrl: 'https://example.com/local-formula-sheet.pdf',
      order: 1,
      isFreePreview: false,
    },
  ],
  createdAt: nowIso,
  updatedAt: nowIso,
});

await seedDoc('batches/batch-01/lectures/lec-local-free-01', {
  id: 'lec-local-free-01',
  batchId: 'batch-01',
  subjectId: 'sub_math_01',
  chapterId: 'chap-local-01',
  title: 'Demo Lecture: Limits & Continuity',
  description: 'Free preview lecture for guest/Explore Syllabus testing',
  durationMinutes: 25,
  videoSourceType: 'youtube',
  encryptedVideoId: 'WUvTyaaNkzM',
  thumbnailUrl: '',
  order: 1,
  isFreePreview: true,
  pdfNotes: [],
  createdAt: nowIso,
});

await seedDoc('batches/batch-01/lectures/lec-local-paid-01', {
  id: 'lec-local-paid-01',
  batchId: 'batch-01',
  subjectId: 'sub_math_01',
  chapterId: 'chap-local-01',
  title: 'Masterclass: Derivatives & Applications',
  description: 'Paid lecture (locked preview for non-enrolled students)',
  durationMinutes: 45,
  videoSourceType: 'youtube',
  encryptedVideoId: 'WUvTyaaNkzM',
  thumbnailUrl: '',
  order: 2,
  isFreePreview: false,
  pdfNotes: [
    {
      id: 'note-local-lec-01',
      title: 'Derivatives DPP 1',
      pdfUrl: 'https://example.com/local-dpp-1.pdf',
      order: 1,
      isFreePreview: false,
    },
  ],
  createdAt: nowIso,
});

await seedDoc('batches/batch-01/tests/loadtest_benchmark_exam', {
  id: 'loadtest_benchmark_exam',
  testId: 'loadtest_benchmark_exam',
  title: 'Local Benchmark Mock Exam',
  topic: 'Calculus',
  batchId: 'batch-01',
  chapterId: 'chap-local-01',
  questionCount: 25,
  timeLimitMinutes: 60,
  totalMarks: 100,
  isPublished: true,
  updatedAt: nowIso,
});

console.log('✅ Local Firestore Emulator & Local D1 seeded cleanly (Zero Cloud Quota).');
process.exit(0);
