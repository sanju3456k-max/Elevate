import { spawn, execSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';

const rootDir = process.cwd();
const workerDir = path.join(rootDir, 'cloudflare-live-worker');
const emulatorDataDir = path.join(rootDir, '.emulator-data');
const emulatorTempDir = path.join(rootDir, '.emulator-data-tmp');
const namedDbSnapshotFile = path.join(rootDir, '.emulator-data-named-db.json');
const fbCfgPath = path.join(rootDir, 'firebase-applet-config.json');
const fbCfg = fs.existsSync(fbCfgPath) ? JSON.parse(fs.readFileSync(fbCfgPath, 'utf8')) : {};
const fbProjectId = fbCfg.projectId || 'mock-math-test';
const fbNamedDatabaseId = fbCfg.firestoreDatabaseId || '(default)';
const children = [];
let shuttingDown = false;
let isExportingSnapshot = false;
let snapshotTimer = null;

async function backupNamedFirestoreDb() {
  if (!fbNamedDatabaseId || fbNamedDatabaseId === '(default)') return;
  try {
    const parent = `projects/${fbProjectId}/databases/${fbNamedDatabaseId}/documents`;
    const res = await fetch(`http://127.0.0.1:8080/v1/${parent}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ structuredQuery: { from: [{ allDescendants: true }] } }),
    });
    if (!res.ok) return;
    const rows = await res.json();
    const docs = Array.isArray(rows)
      ? rows.filter((r) => r && r.document && r.document.name).map((r) => ({ name: r.document.name, fields: r.document.fields || {} }))
      : [];
    if (docs.length > 0 || fs.existsSync(namedDbSnapshotFile)) {
      const tmpFile = `${namedDbSnapshotFile}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify({ projectId: fbProjectId, databaseId: fbNamedDatabaseId, docs }, null, 2));
      fs.renameSync(tmpFile, namedDbSnapshotFile);
    }
  } catch {}
}

async function restoreNamedFirestoreDb() {
  if (!fbNamedDatabaseId || fbNamedDatabaseId === '(default)' || !fs.existsSync(namedDbSnapshotFile)) return;
  try {
    const snap = JSON.parse(fs.readFileSync(namedDbSnapshotFile, 'utf8'));
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    for (const d of docs) {
      if (!d?.name) continue;
      await fetch(`http://127.0.0.1:8080/v1/${d.name}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
        body: JSON.stringify({ fields: d.fields || {} }),
      }).catch(() => {});
    }
    if (docs.length > 0) {
      console.log(`💾 Restored ${docs.length} document(s) into Firestore named DB (${fbNamedDatabaseId})`);
    }
  } catch {}
}

async function exportEmulatorSnapshot() {
  if (isExportingSnapshot) return;
  isExportingSnapshot = true;
  try {
    await backupNamedFirestoreDb();
    fs.rmSync(emulatorTempDir, { recursive: true, force: true });
    const res = await fetch('http://127.0.0.1:4400/_admin/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: emulatorTempDir, initiatedBy: 'local-stack' }),
    });
    if (res.ok && fs.existsSync(path.join(emulatorTempDir, 'firebase-export-metadata.json'))) {
      fs.rmSync(emulatorDataDir, { recursive: true, force: true });
      fs.renameSync(emulatorTempDir, emulatorDataDir);
    }
  } catch {
    // Hub may not be up yet or already stopped
  } finally {
    isExportingSnapshot = false;
  }
}

function detectJava21Home() {
  if (process.platform !== 'win32') return null;
  const roots = [
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Microsoft',
  ];
  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    const dirs = fs.readdirSync(base).filter((d) => /^jdk-2[1-9]/i.test(d));
    if (dirs.length > 0) {
      return path.join(base, dirs[0]);
    }
  }
  return null;
}

function ensureJava21InEnv() {
  let needsJdk21 = false;
  try {
    const javaOut = execSync('java -version 2>&1', { encoding: 'utf8' });
    const m = javaOut.match(/version "(\d+)/);
    const major = m ? Number(m[1]) : 0;
    if (major > 0 && major < 21) needsJdk21 = true;
  } catch {
    needsJdk21 = true;
  }
  if (!needsJdk21) return;

  const jdk21Home = detectJava21Home();
  if (jdk21Home && fs.existsSync(path.join(jdk21Home, 'bin', 'java.exe'))) {
    process.env.JAVA_HOME = jdk21Home;
    process.env.PATH = `${path.join(jdk21Home, 'bin')}${path.delimiter}${process.env.PATH || ''}`;
    console.log(`☕ Auto-configured JDK 21+: ${jdk21Home}`);
    return;
  }
  console.error('❌ Firebase Local Emulator Suite requires JDK 21+, and none was found in PATH or Program Files.');
  console.error('   Install JDK 21+ (e.g. `winget install EclipseAdoptium.Temurin.21.JDK`) and re-run `npm run local:stack`.');
  process.exit(1);
}

async function seedDefaultAuthEmulatorAccounts() {
  try {
    const cfgPath = path.join(rootDir, 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return;
    const fbCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const apiKey = fbCfg.apiKey || 'fake-api-key';
    const defaults = [
      { email: 'sanju3456k@gmail.com', name: 'Sanju Kumar (Master Admin)' },
      { email: 'student.local@example.com', name: 'Local Test Student' },
    ];
    for (const acc of defaults) {
      const fakeIdToken = JSON.stringify({
        sub: `emu_${acc.email.replace(/[^a-z0-9]/gi, '_')}`,
        email: acc.email,
        email_verified: true,
        name: acc.name,
      });
      await fetch(
        `http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(apiKey)}`,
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
      ).catch(() => {});
    }
  } catch {}
}

function waitForPort(port, host = '127.0.0.1', timeoutMs = 45000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = new net.Socket();
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      const retry = () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`Timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 400);
        }
      };
      socket.once('error', retry);
      socket.once('timeout', retry);
      socket.connect(port, host);
    };
    attempt();
  });
}

function startChild(label, command, cwd, extraEnv = {}) {
  const child = spawn(command, {
    cwd,
    shell: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...extraEnv,
    },
  });
  child.on('exit', (code) => {
    if (!shuttingDown && code !== 0) {
      console.error(`[${label}] exited unexpectedly with code ${code}`);
    }
  });
  children.push(child);
  return child;
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (snapshotTimer) {
    clearInterval(snapshotTimer);
    snapshotTimer = null;
  }
  console.log('\n🛑 Saving emulator state & shutting down local emulator stack...');
  await exportEmulatorSnapshot().catch(() => {});
  for (const child of children) {
    if (!child.pid) continue;
    try {
      if (process.platform === 'win32') {
        execSync(`taskkill /pid ${child.pid} /t /f`, { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('🚀 Starting isolated local Firebase + Cloudflare + Elevate stack (Zero Cloud Quota)...');

ensureJava21InEnv();

// 0. Ensure local Cloudflare D1 schema is migrated
try {
  execSync('npx wrangler d1 migrations apply elevate-db --local', {
    cwd: workerDir,
    stdio: 'inherit',
  });
} catch (err) {
  console.warn('⚠️ Local D1 migration notice:', err?.message || err);
}

// 1. Firebase Local Emulator Suite (Firestore :8080, Auth :9099, UI :4000) with persistent .emulator-data
if (
  !fs.existsSync(path.join(emulatorDataDir, 'firebase-export-metadata.json')) &&
  fs.existsSync(path.join(emulatorTempDir, 'firebase-export-metadata.json'))
) {
  try {
    fs.rmSync(emulatorDataDir, { recursive: true, force: true });
    fs.renameSync(emulatorTempDir, emulatorDataDir);
  } catch {}
}
const hasSavedState = fs.existsSync(path.join(emulatorDataDir, 'firebase-export-metadata.json'));
const emulatorArgs = [
  `npx firebase emulators:start --project "${fbProjectId}" --only firestore,auth`,
  hasSavedState ? `--import="${emulatorDataDir}"` : '',
  `--export-on-exit="${emulatorDataDir}"`,
]
  .filter(Boolean)
  .join(' ');

startChild('firebase-emulators', emulatorArgs, rootDir);

// 2. Local Cloudflare Worker (--local :8787, local D1/KV/DO)
startChild(
  'wrangler-local',
  'npx wrangler dev --local --port 8787 --var ALLOW_EMULATOR_AUTH:true --var FIRESTORE_EMULATOR_ORIGIN:http://127.0.0.1:8080',
  workerDir
);

// 3. Elevate App + Vite Dev Server (:3000) wired to local emulators
startChild(
  'elevate-dev',
  'npx tsx server.ts',
  rootDir,
  {
    VITE_DEV: 'true',
    VITE_USE_EMULATORS: 'true',
    VITE_LIVE_API_URL: 'http://127.0.0.1:8787',
    LOCAL_MOCK_DRIVE: 'true',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  }
);

try {
  await Promise.all([
    waitForPort(8080, '127.0.0.1', 90000),
    waitForPort(9099, '127.0.0.1', 90000),
    waitForPort(8787, '127.0.0.1', 60000),
    waitForPort(3000, '127.0.0.1', 60000),
  ]);
  await restoreNamedFirestoreDb();
  await seedDefaultAuthEmulatorAccounts();
  await exportEmulatorSnapshot();
  snapshotTimer = setInterval(() => {
    void exportEmulatorSnapshot();
  }, 10000);
  console.log('\n==============================================================');
  console.log('🧪 [LOCAL EMULATOR STACK READY — ZERO CLOUD QUOTA]');
  console.log('   • Elevate App:        http://localhost:3000');
  console.log('   • Cloudflare Worker:  http://127.0.0.1:8787');
  console.log('   • Firestore Emulator: 127.0.0.1:8080');
  console.log('   • Auth Emulator:      http://127.0.0.1:9099 (sanju3456k@gmail.com + student.local@example.com)');
  console.log('   • Emulator UI:        http://127.0.0.1:4000');
  console.log('   • Persistence:        .emulator-data/');
  console.log('   Next: run `npm run local:seed` or `npm run local:test:batches`');
  console.log('==============================================================\n');
} catch (err) {
  console.error('❌ Failed to start local stack:', err?.message || err);
  shutdown();
}
