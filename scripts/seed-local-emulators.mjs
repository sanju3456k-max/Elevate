import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  connectFirestoreEmulator,
  doc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';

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
const app = initializeApp(fbConfig, `local_seed_${Date.now()}`);
const db = getFirestore(app);

const rawHost = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').trim();
const [host, portStr] = rawHost.split(':');
connectFirestoreEmulator(db, host || '127.0.0.1', Number(portStr || 8080));

await setDoc(
  doc(db, 'test_leaderboards', 'MASTER_CATALOG'),
  {
    updatedAt: serverTimestamp(),
    seededLocally: true,
    batches: [
      {
        id: 'batch-01',
        title: 'Local Load Test Batch',
        subject: 'Mathematics',
        description: 'Seeded locally for zero-quota emulator testing',
      },
    ],
  },
  { merge: true }
);

await setDoc(
  doc(db, 'batches', 'batch-01'),
  {
    id: 'batch-01',
    title: 'Local Load Test Batch',
    subject: 'Mathematics',
    isPublished: true,
    updatedAt: serverTimestamp(),
  },
  { merge: true }
);

await setDoc(
  doc(db, 'tests', 'loadtest_benchmark_exam'),
  {
    id: 'loadtest_benchmark_exam',
    title: 'Local Benchmark Mock Exam',
    batchId: 'batch-01',
    durationMinutes: 60,
    totalMarks: 100,
    isPublished: true,
    updatedAt: serverTimestamp(),
  },
  { merge: true }
);

console.log('✅ Local Firestore Emulator & Local D1 seeded cleanly (Zero Cloud Quota).');
process.exit(0);
