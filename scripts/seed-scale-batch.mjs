import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2);
const hasLocalFlag = args.includes('--local');
const rawEmulatorHost = String(
  process.env.FIRESTORE_EMULATOR_HOST || (hasLocalFlag ? '127.0.0.1:8080' : '')
).trim();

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

async function commitWrites(writes) {
  const res = await fetch(`${emulatorBaseUrl}:commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Firestore Emulator commit failed (${res.status}): ${txt}`);
  }
}

console.log(`2. Seeding Local Firestore Emulator (${rawEmulatorHost}) with 300 videos, 300 Drive PDF notes, 300 tests...`);

const TOTAL_CHAPTERS = 15;
const ITEMS_PER_CHAPTER = 20;
const TOTAL_TESTS = 300;

const chapters = [];
let videoSeq = 1;
let noteSeq = 1;

for (let c = 1; c <= TOTAL_CHAPTERS; c++) {
  const chapterId = `ch_scale_${String(c).padStart(2, '0')}`;
  const lectures = [];
  const notes = [];

  for (let i = 1; i <= ITEMS_PER_CHAPTER; i++) {
    const vIdx = String(videoSeq).padStart(3, '0');
    lectures.push({
      id: `vid_scale_${vIdx}`,
      title: `Scale Lecture ${vIdx} — Topic ${c}.${i}`,
      encryptedVideoId: 'WUvTyaaNkzM',
      durationMinutes: 45,
      order: i,
    });
    videoSeq++;

    const nIdx = String(noteSeq).padStart(3, '0');
    const driveFileId = `local_drive_pdf_${nIdx}`;
    notes.push({
      id: `note_scale_${nIdx}`,
      title: `Scale Notes PDF ${nIdx} — Chapter ${c}`,
      pdfUrl: `https://drive.google.com/file/d/${driveFileId}/view`,
      driveFileId,
      order: i,
    });
    noteSeq++;
  }

  chapters.push({
    id: chapterId,
    title: `Chapter ${String(c).padStart(2, '0')}: Scale Module`,
    order: c,
    lectures,
    notes,
  });
}

const nowIso = new Date().toISOString();

await commitWrites([
  {
    update: {
      name: `${baseDocPath}/batches/batch_scale_300`,
      fields: toFsFields({
        id: 'batch_scale_300',
        title: 'Scale Test Batch (300 Videos • 300 Notes • 300 Tests)',
        subject: 'Mathematics',
        isPublished: true,
        chaptersCount: TOTAL_CHAPTERS,
        videosCount: 300,
        notesCount: 300,
        testsCount: TOTAL_TESTS,
        chapters,
        updatedAt: nowIso,
      }),
    },
  },
  {
    update: {
      name: `${baseDocPath}/test_leaderboards/MASTER_CATALOG`,
      fields: toFsFields({
        updatedAt: nowIso,
        seededLocally: true,
        scaleBatchId: 'batch_scale_300',
        totalTests: TOTAL_TESTS,
        totalVideos: 300,
        totalNotes: 300,
      }),
    },
  },
]);

const testWrites = [];
for (let t = 1; t <= TOTAL_TESTS; t++) {
  const tId = `scale_test_${String(t).padStart(3, '0')}`;
  testWrites.push({
    update: {
      name: `${baseDocPath}/batches/batch_scale_300/tests/${tId}`,
      fields: toFsFields({
        id: tId,
        title: `Scale Mock Test ${String(t).padStart(3, '0')}`,
        batchId: 'batch_scale_300',
        durationMinutes: 60,
        totalMarks: 100,
        questionCount: 25,
        isPublished: true,
        questions: [
          { id: 'q1', text: 'Sample Q1', options: ['A', 'B', 'C', 'D'], correctIndex: 0 },
          { id: 'q2', text: 'Sample Q2', options: ['A', 'B', 'C', 'D'], correctIndex: 1 },
        ],
        updatedAt: nowIso,
      }),
    },
  });
}
await commitWrites(testWrites);

console.log('✅ Seeded Local Firestore Emulator: 1 batch, 300 videos, 300 Drive PDF notes, 300 tests (Zero Cloud Quota).');
process.exit(0);
