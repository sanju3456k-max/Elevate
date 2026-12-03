import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { resolveTenantSpec } from './lib/instituteSpecLoader.mjs';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
const shouldDeploy = args.includes('--deploy');

if (!target) {
  console.error('Usage: node scripts/generate-tenant-rules.mjs <slugOrFlavorOrSpecPath> [--deploy]');
  process.exit(1);
}

const rootDir = process.cwd();
const spec = resolveTenantSpec(target, { rootDir });
const flavor = spec.identity.flavorName;
const projectId = spec.firebase?.webConfig?.projectId || '';
const ownerEmail = String(spec.identity.ownerEmail || '').trim().toLowerCase();
const teamAdminEmails = (spec.identity.teamAdminEmails || [])
  .map((e) => String(e || '').trim().toLowerCase())
  .filter((e) => e && e !== ownerEmail);

if (!ownerEmail) {
  console.error('ownerEmail missing in tenant spec');
  process.exit(1);
}

const baseRules = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf-8');
let tenantRules = baseRules.replace(/sanju3456k@gmail\.com/gi, ownerEmail);

// If teamAdminEmails are configured, also expand literal owner-email super-admin equality checks cleanly
if (teamAdminEmails.length > 0) {
  const escapedOwner = ownerEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const literalArray = [ownerEmail, ...teamAdminEmails].map((e) => `'${e}'`).join(', ');
  tenantRules = tenantRules.replace(
    new RegExp(`request\\.auth\\.token\\.email\\.lower\\(\\)\\s*==\\s*'${escapedOwner}'`, 'g'),
    `request.auth.token.email.lower() in [${literalArray}]`
  );
}

const outDir = path.join(rootDir, 'dist-tenants', flavor);
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'firestore.rules');
fs.writeFileSync(outPath, tenantRules, 'utf-8');
console.log(`Generated ${outPath} with ownerEmail=${ownerEmail}${teamAdminEmails.length ? ` (+${teamAdminEmails.length} teamAdminEmails)` : ''}`);

if (process.platform === 'win32') {
  try {
    execSync(`powershell -NoProfile -Command "Get-Content -Raw '${outPath}' | Set-Clipboard"`, {
      stdio: 'inherit',
    });
    console.log('Copied tenant firestore.rules to Windows clipboard!');
  } catch {
    // Ignore clipboard error
  }
}

if (shouldDeploy) {
  if (!projectId) {
    console.error('Cannot deploy: firebase.webConfig.projectId missing.');
    process.exit(1);
  }
  const tempFirebaseJson = path.join(outDir, 'firebase.json');
  fs.writeFileSync(
    tempFirebaseJson,
    JSON.stringify({ firestore: { rules: 'firestore.rules' } }, null, 2),
    'utf-8'
  );
  const firebaseBin = process.platform === 'win32' ? 'firebase.cmd' : 'firebase';
  console.log(`Deploying firestore.rules to Firebase project "${projectId}"...`);
  try {
    execSync(`${firebaseBin} deploy --only firestore:rules --project ${projectId}`, {
      cwd: outDir,
      stdio: 'inherit',
    });
  } catch (err) {
    console.warn(`Firebase CLI deploy failed (rules are still copied to clipboard for manual paste): ${err?.message || err}`);
    process.exitCode = 1;
  }
}
