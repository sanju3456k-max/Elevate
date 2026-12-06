import { spawn, execSync } from 'child_process';
import net from 'net';
import path from 'path';

const rootDir = process.cwd();
const workerDir = path.join(rootDir, 'cloudflare-live-worker');
const children = [];
let shuttingDown = false;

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

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n🛑 Shutting down local emulator stack...');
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

// Verify JDK 21+ required by firebase-tools >= 14 emulators
try {
  const javaOut = execSync('java -version 2>&1', { encoding: 'utf8' });
  const m = javaOut.match(/version "(\d+)/);
  const major = m ? Number(m[1]) : 0;
  if (major > 0 && major < 21) {
    console.error(`❌ Firebase Local Emulator Suite (firebase-tools >= 14) requires JDK 21+, but found Java ${major}.`);
    console.error('   Install JDK 21+ (e.g. `winget install EclipseAdoptium.Temurin.21.JDK`) and re-run `npm run local:stack`.');
    process.exit(1);
  }
} catch {
  console.warn('⚠️ Could not detect Java runtime; Firebase Emulators require JDK 21+.');
}

// 1. Firebase Local Emulator Suite (Firestore :8080, Auth :9099, UI :4000)
startChild(
  'firebase-emulators',
  'npx firebase emulators:start --only firestore,auth',
  rootDir
);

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
    waitForPort(8080),
    waitForPort(9099),
    waitForPort(8787),
    waitForPort(3000),
  ]);
  console.log('\n==============================================================');
  console.log('🧪 [LOCAL EMULATOR STACK READY — ZERO CLOUD QUOTA]');
  console.log('   • Elevate App:        http://localhost:3000');
  console.log('   • Cloudflare Worker:  http://127.0.0.1:8787');
  console.log('   • Firestore Emulator: 127.0.0.1:8080');
  console.log('   • Auth Emulator:      http://127.0.0.1:9099');
  console.log('   • Emulator UI:        http://127.0.0.1:4000');
  console.log('   Next: run `npm run local:seed` and `npm run local:loadtest`');
  console.log('==============================================================\n');
} catch (err) {
  console.error('❌ Failed to start local stack:', err?.message || err);
  shutdown();
}
