import { execFileSync } from 'child_process';
import path from 'path';
import { resolveTenantSpec, validateNormalizedSpec } from './lib/instituteSpecLoader.mjs';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('-'));

if (!target) {
  console.error(
    'Usage: node scripts/build-from-spec.mjs <slugOrFlavorOrSpecPath> [--apk] [--aab] [--pwa] [--rules] [--worker] [--all-targets] [--release] [--publish]'
  );
  process.exit(1);
}

const runAll = args.includes('--all-targets');
let wantApk = args.includes('--apk') || args.includes('--aab') || runAll;
const wantAab = args.includes('--aab');
const wantPwa = args.includes('--pwa') || runAll;
const wantRules = args.includes('--rules') || runAll;
const wantWorker = args.includes('--worker') || runAll;
const isRelease = args.includes('--release');
const shouldPublish = args.includes('--publish');

// Default to APK build if no target flags were passed
if (!wantApk && !wantPwa && !wantRules && !wantWorker) {
  wantApk = true;
}

const rootDir = process.cwd();
const spec = resolveTenantSpec(target, { rootDir });
const validation = validateNormalizedSpec(spec, { requireGoogleServices: wantApk });

console.log(`\n=== Elevate White-Label Orchestrator ===`);
console.log(`Institute : ${spec.identity.appName} (${spec.identity.slug})`);
console.log(`Package   : ${spec.identity.applicationId}`);
console.log(`Source    : ${spec._meta.sourcePath}`);

if (!validation.valid) {
  console.error(`\nSpec validation failed:\n - ${validation.errors.join('\n - ')}`);
  process.exit(1);
}
for (const w of validation.warnings) {
  console.warn(`[WARN] ${w}`);
}

const specArg = spec._meta.sourcePath;

if (wantRules) {
  console.log('\n[1/4] Generating Firestore Rules...');
  execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'generate-tenant-rules.mjs'), specArg], {
    stdio: 'inherit',
  });
}

if (wantWorker) {
  console.log('\n[2/4] Generating Cloudflare Worker Config...');
  execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'generate-tenant-worker.mjs'), specArg], {
    stdio: 'inherit',
  });
}

if (wantPwa) {
  console.log('\n[3/4] Building Isolated PWA Bundle...');
  execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'build-tenant-pwa.mjs'), specArg], {
    stdio: 'inherit',
  });
}

if (wantApk) {
  console.log(`\n[4/4] Building Android ${wantAab ? 'AAB' : 'APK'} (${isRelease ? 'Release' : 'Debug'})...`);
  const apkArgs = [
    path.join(rootDir, 'scripts', 'build-tenant-apk.mjs'),
    specArg,
    isRelease ? 'Release' : 'Debug',
  ];
  if (wantAab) apkArgs.push('--aab');
  if (shouldPublish) apkArgs.push('--publish');
  execFileSync(process.execPath, apkArgs, { stdio: 'inherit' });
}

console.log('\n=== White-Label Build Completed Successfully ===');
