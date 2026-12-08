import { execFileSync, execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const distDir = path.join(rootDir, 'dist');
const androidPublicDir = path.join(androidDir, 'app', 'src', 'main', 'assets', 'public');
const debugApkPath = path.join(
  androidDir,
  'app',
  'build',
  'outputs',
  'apk',
  'elevatePrimary',
  'debug',
  'app-elevatePrimary-debug.apk'
);

const args = new Set(process.argv.slice(2));
const doBuild = args.has('--build') || args.size === 0;
const doReverse = args.has('--reverse') || args.has('--install') || args.size === 0;
const doInstall = args.has('--install') || args.size === 0;

const FORWARD_PORTS = [8080, 9099, 8787, 3000, 4000];

function getConnectedAdbDevices() {
  const out = execFileSync('adb', ['devices', '-l'], { encoding: 'utf8' });
  return out
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line && /\sdevice(\s|$)/.test(line))
    .map((line) => {
      const parts = line.split(/\s+/);
      const serial = parts[0];
      const modelMatch = line.match(/model:([^\s]+)/);
      return { serial, model: modelMatch ? modelMatch[1] : serial };
    });
}

if (doBuild) {
  console.log('1. Building Vite bundle in --mode emulator (production build remains untouched)...');
  execSync('npx vite build --mode emulator', { cwd: rootDir, stdio: 'inherit', shell: true });

  console.log('2. Syncing dist/ -> android/app/src/main/assets/public...');
  fs.rmSync(androidPublicDir, { recursive: true, force: true });
  fs.mkdirSync(androidPublicDir, { recursive: true });
  fs.cpSync(distDir, androidPublicDir, { recursive: true });

  console.log('3. Building Debug APK (elevatePrimaryDebug)...');
  const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
  execSync(`${gradlew} assembleElevatePrimaryDebug`, { cwd: androidDir, stdio: 'inherit', shell: true });
  console.log(`✅ Built Debug APK: ${debugApkPath}`);
}

const devices = doReverse || doInstall ? getConnectedAdbDevices() : [];
if ((doReverse || doInstall) && devices.length === 0) {
  console.log('⚠️ No connected ADB devices found. Connect via USB or Wi-Fi debugging and re-run.');
  process.exit(0);
}

if (doReverse) {
  for (const dev of devices) {
    console.log(`🔌 Forwarding local emulator ports to ${dev.model} (${dev.serial})...`);
    for (const port of FORWARD_PORTS) {
      execFileSync('adb', ['-s', dev.serial, 'reverse', `tcp:${port}`, `tcp:${port}`], { stdio: 'inherit' });
    }
  }
  console.log(`✅ adb reverse active for ports: ${FORWARD_PORTS.join(', ')}`);
}

if (doInstall) {
  if (!fs.existsSync(debugApkPath)) {
    console.error(`❌ Debug APK not found at ${debugApkPath}. Run with --build first.`);
    process.exit(1);
  }
  for (const dev of devices) {
    console.log(`📲 Installing local-emulator APK on ${dev.model} (${dev.serial})...`);
    try {
      execFileSync('adb', ['-s', dev.serial, 'install', '-r', debugApkPath], { stdio: 'pipe' });
    } catch (err) {
      const msg = `${err?.stderr || ''}${err?.stdout || ''}${err?.message || ''}`;
      if (msg.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE')) {
        console.log(`🔄 Signature mismatch with existing com.elevate.app.local on ${dev.model}; uninstalling & installing Debug APK...`);
        try {
          execFileSync('adb', ['-s', dev.serial, 'uninstall', 'com.elevate.app.local'], { stdio: 'inherit' });
        } catch {}
        execFileSync('adb', ['-s', dev.serial, 'install', debugApkPath], { stdio: 'inherit' });
      } else {
        throw err;
      }
    }
  }
  console.log(`✅ Installed on ${devices.length} device(s).`);
}
