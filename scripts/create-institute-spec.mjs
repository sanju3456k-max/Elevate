import fs from 'fs';
import path from 'path';
import readline from 'readline/promises';
import {
  resolveTenantSpec,
  SPECS_DIR_NAME,
  validateNormalizedSpec,
} from './lib/instituteSpecLoader.mjs';

const rootDir = process.cwd();
const args = process.argv.slice(2);
const importIdx = args.indexOf('--import');

function toSlug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function toCamel(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1)))
    .join('');
}

if (importIdx !== -1) {
  const target = args[importIdx + 1];
  if (!target) {
    console.error('Usage: npm run tenant:import -- <existing-slug>');
    process.exit(1);
  }
  const spec = resolveTenantSpec(target, { rootDir });
  let logoDataUrl = spec.branding.logoDataUrl || '';
  if (!logoDataUrl && spec.branding.logoPath && fs.existsSync(spec.branding.logoPath)) {
    const ext = path.extname(spec.branding.logoPath).toLowerCase().replace('.', '') || 'png';
    const mime = ext === 'jpg' ? 'jpeg' : ext;
    logoDataUrl = `data:image/${mime};base64,${fs.readFileSync(spec.branding.logoPath).toString('base64')}`;
  }

  const outObj = {
    $schema: './institute.schema.json',
    schemaVersion: 1,
    identity: spec.identity,
    branding: {
      logoDataUrl,
      logoPath: '',
      accentColor: spec.branding.accentColor || '#0b57d0',
      storePage: spec.branding.storePage || {},
    },
    firebase: spec.firebase,
    android: {
      versionName: spec.android.versionName || '1.0.0',
      versionCode: spec.android.versionCode || 1,
      apkDownloadUrl: spec.android.apkDownloadUrl,
      signing: spec.android.signing,
    },
    backend: spec.backend,
    integrations: spec.integrations,
    features: spec.features,
    createdAt: spec.createdAt,
    updatedAt: new Date().toISOString(),
  };

  const specsDir = path.join(rootDir, SPECS_DIR_NAME);
  fs.mkdirSync(specsDir, { recursive: true });
  const outPath = path.join(specsDir, `${spec.identity.slug}.institute.json`);
  fs.writeFileSync(outPath, JSON.stringify(outObj, null, 2) + '\n', 'utf-8');
  console.log(`Exported unified spec: ${path.relative(rootDir, outPath)}`);
  process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, fallback = '') => {
  const suffix = fallback ? ` [${fallback}]` : '';
  const ans = (await rl.question(`${q}${suffix}: `)).trim();
  return ans || fallback;
};

try {
  console.log('\n=== Elevate White-Label Spec Wizard (CLI) ===\n');
  const appName = await ask('1. Institute / App Name');
  const defaultSlug = toSlug(appName);
  const slug = await ask('2. URL Slug', defaultSlug);
  const flavorName = await ask('3. Android Flavor Name (camelCase)', toCamel(slug));
  const instituteId = await ask('4. Institute ID', `inst_${slug.split('-')[0] || 'client'}_01`);
  const applicationId = await ask('5. Android Package ID', `com.elevate.${slug.replace(/-/g, '')}`);
  const ownerEmail = (await ask('6. Primary Owner Gmail')).toLowerCase();
  const teamRaw = await ask('7. Team Admin Emails (comma-separated, optional)', '');
  const logoPathInput = await ask('8. Path to logo PNG (optional, embedded into JSON)', '');
  const gsPathInput = await ask('9. Path to google-services.json', '');

  let googleServicesJson = null;
  if (gsPathInput && fs.existsSync(gsPathInput)) {
    googleServicesJson = JSON.parse(fs.readFileSync(gsPathInput, 'utf-8'));
  }

  let logoDataUrl = '';
  if (logoPathInput && fs.existsSync(logoPathInput)) {
    const ext = path.extname(logoPathInput).toLowerCase().replace('.', '') || 'png';
    const mime = ext === 'jpg' ? 'jpeg' : ext;
    logoDataUrl = `data:image/${mime};base64,${fs.readFileSync(logoPathInput).toString('base64')}`;
  }

  const defaultProj = googleServicesJson?.project_info?.project_id || '';
  const defaultBucket = googleServicesJson?.project_info?.storage_bucket || (defaultProj ? `${defaultProj}.firebasestorage.app` : '');
  const defaultSender = googleServicesJson?.project_info?.project_number || '';
  const defaultOauth =
    (googleServicesJson?.client?.[0]?.oauth_client || []).find((c) => c.client_type === 3)?.client_id || '';

  const projectId = await ask('10. Firebase Project ID', defaultProj);
  const apiKey = await ask('11. Firebase Web API Key');
  const authDomain = await ask('12. Firebase Auth Domain', projectId ? `${projectId}.firebaseapp.com` : '');
  const storageBucket = await ask('13. Firebase Storage Bucket', defaultBucket);
  const messagingSenderId = await ask('14. Firebase Messaging Sender ID', defaultSender);
  const appId = await ask('15. Firebase Web App ID');
  const oAuthClientId = await ask('16. Google Sign-In Web OAuth Client ID (optional)', defaultOauth);
  const liveApiUrl = await ask('17. Dedicated Cloudflare Worker URL (optional)', '');
  const geminiApiKey = await ask('18. Client Gemini API Key (optional)', '');

  const specObj = {
    $schema: './institute.schema.json',
    schemaVersion: 1,
    identity: {
      instituteId,
      slug,
      flavorName,
      appName,
      applicationId,
      ownerEmail,
      teamAdminEmails: teamRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    },
    branding: {
      logoDataUrl,
      logoPath: '',
      accentColor: '#0b57d0',
      storePage: {
        publishedToAppStore: false,
        tagline: `Dedicated Batch Lectures & Mock Tests for ${appName}`,
        description: `Official learning app for ${appName} students.`,
        highlights: ['Video Lectures', 'Chapter-wise Mock Tests', 'Instant Analytics'],
        contactEmail: ownerEmail,
      },
    },
    firebase: {
      webConfig: {
        apiKey,
        authDomain,
        projectId,
        firestoreDatabaseId: 'default',
        storageBucket,
        messagingSenderId,
        appId,
        oAuthClientId,
      },
      googleServicesJson,
    },
    android: {
      versionName: '1.0.0',
      versionCode: 1,
      apkDownloadUrl: `./${slug}.apk`,
      signing: { mode: 'shared', keystorePath: '', keystorePassword: '', keyAlias: '', keyPassword: '' },
    },
    backend: {
      mode: liveApiUrl ? 'isolated-worker' : 'shared',
      liveApiUrl,
      cloudflare: {
        workerName: `${slug}-live-api`,
        d1DatabaseName: `${slug}-db`,
        d1DatabaseId: '',
        kvNamespaceId: '',
        allowedOrigins: ['https://localhost', 'capacitor://localhost'],
      },
    },
    integrations: {
      geminiApiKey,
      youtubeApiKey: '',
      appsScriptWebhookUrl: '',
      appsScriptHmacSecret: '',
      appsScriptEncKey: '',
    },
    features: {
      enforceAndroidOnly: false,
      featureSwitches: {
        CLOUDFLARE_LEADERBOARDS: true,
        CLOUDFLARE_REMEDIAL_D1: true,
        CLOUDFLARE_CATALOGS_D1: true,
        CLOUDFLARE_PUBLISHED_CATALOG_KV: true,
        MASTER_SHEETS_EXPORT: true,
        MASTER_SHEETS_LINKED_SYNC: true,
        MASTER_APPS_SCRIPT_BRIDGE: false,
      },
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const validation = validateNormalizedSpec({
    ...specObj,
    _meta: { sourceType: 'unified-spec', sourcePath: '', sourceDir: rootDir, rootDir },
  });
  if (!validation.valid) {
    console.warn('\nValidation warnings/errors:');
    validation.errors.forEach((e) => console.warn(` - ${e}`));
  }

  const specsDir = path.join(rootDir, SPECS_DIR_NAME);
  fs.mkdirSync(specsDir, { recursive: true });
  const outPath = path.join(specsDir, `${slug}.institute.json`);
  fs.writeFileSync(outPath, JSON.stringify(specObj, null, 2) + '\n', 'utf-8');
  console.log(`\nSaved single-file spec: ${path.relative(rootDir, outPath)}`);
  console.log(`Next command: npm run tenant:build -- ${slug} --all-targets\n`);
} finally {
  rl.close();
}
