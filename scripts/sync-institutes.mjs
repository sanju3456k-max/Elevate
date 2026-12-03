import fs from 'fs';
import path from 'path';
import {
  extractPublicRegistryEntry,
  hydrateTenantBuildDir,
  listAllTenantSpecs,
  validateNormalizedSpec,
} from './lib/instituteSpecLoader.mjs';

const rootDir = process.cwd();
const publicTenantsDir = path.join(rootDir, 'public', 'assets', 'tenants');
const APK_RELEASE_ORIGIN = (
  process.env.VITE_APK_RELEASE_ORIGIN ||
  'https://github.com/sanju3456k-max/Elevate/releases/latest/download'
).replace(/\/+$/, '');

export function syncInstitutes({ filterTarget } = {}) {
  const specs = listAllTenantSpecs({ rootDir });
  if (specs.length === 0) {
    console.log('[sync-institutes] No institutes or white-label specs found; skipping.');
    return [];
  }

  fs.mkdirSync(publicTenantsDir, { recursive: true });

  // Read existing manifest so cloud CI builds without local *.apk binaries preserve measured sizes.
  let existingManifest = null;
  try {
    const manifestPath = path.join(rootDir, 'public', 'app-version.json');
    if (fs.existsSync(manifestPath)) {
      existingManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    }
  } catch {}

  let gradleVersionName = '1.0';
  let gradleVersionCode = 1;
  try {
    const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
    if (fs.existsSync(gradlePath)) {
      const gradleSrc = fs.readFileSync(gradlePath, 'utf-8');
      const gMatch = gradleSrc.match(/versionName\s+"([^"]+)"/);
      if (gMatch?.[1]) gradleVersionName = gMatch[1];
      const cMatch = gradleSrc.match(/versionCode\s+(\d+)/);
      if (cMatch?.[1]) gradleVersionCode = parseInt(cMatch[1], 10);
    }
  } catch {}

  const generatedEntries = [];

  for (const spec of specs) {
    const validation = validateNormalizedSpec(spec, { requireGoogleServices: true });
    if (!validation.valid) {
      throw new Error(
        `[sync-institutes] Invalid spec for "${spec.identity.slug}":\n - ${validation.errors.join('\n - ')}`
      );
    }

    const { flavorName: flavor, slug, applicationId, appName } = spec.identity;
    const shouldSyncAssets =
      !filterTarget ||
      filterTarget === flavor ||
      filterTarget === slug ||
      filterTarget === spec.identity.instituteId;

    const { hasLogo } = hydrateTenantBuildDir(spec, { rootDir, syncLogo: shouldSyncAssets });

    // Sync optional screenshots if present alongside legacy dir or institutes/<slug>/screenshots/
    const screenshotsSrcDir = path.join(rootDir, 'institutes', slug, 'screenshots');
    const screenshotsOutDir = path.join(publicTenantsDir, flavor, 'screenshots');
    const syncedScreenshots = [];
    if (fs.existsSync(screenshotsSrcDir)) {
      const files = fs
        .readdirSync(screenshotsSrcDir)
        .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
        .sort();
      if (files.length > 0) {
        fs.mkdirSync(screenshotsOutDir, { recursive: true });
        for (const f of files) {
          fs.copyFileSync(path.join(screenshotsSrcDir, f), path.join(screenshotsOutDir, f));
          syncedScreenshots.push(`./assets/tenants/${flavor}/screenshots/${f}`);
        }
      }
    }

    const apkRel = String(spec.android?.apkDownloadUrl || `./${slug}.apk`).replace(/^\.\//, '');
    const localApkPath = path.join(rootDir, 'public', apkRel);
    let measuredSizeLabel = '';
    if (fs.existsSync(localApkPath)) {
      const bytes = fs.statSync(localApkPath).size;
      if (bytes > 0) {
        measuredSizeLabel = `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      }
    }
    if (!measuredSizeLabel) {
      measuredSizeLabel = String(existingManifest?.tenants?.[applicationId]?.sizeLabel || '').trim();
    }

    const entry = extractPublicRegistryEntry(spec, {
      hasLogo,
      measuredSizeLabel,
      syncedScreenshots,
      gradleVersionName,
      gradleVersionCode,
      apkReleaseOrigin: APK_RELEASE_ORIGIN,
    });
    generatedEntries.push(entry);

    console.log(
      `[sync-institutes] Synced ${appName} (flavor=${flavor}, source=${spec._meta.sourceType}, project=${spec.firebase.webConfig.projectId}, size=${measuredSizeLabel || 'default'})`
    );
  }

  let elevateSizeLabel = String(existingManifest?.primary?.sizeLabel || '').trim() || '13.0 MB';
  const elevateApkPath = path.join(rootDir, 'public', 'elevate.apk');
  if (fs.existsSync(elevateApkPath)) {
    const bytes = fs.statSync(elevateApkPath).size;
    if (bytes > 0) elevateSizeLabel = `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  // Only expose legacy institutes or specs explicitly marked publishedToAppStore !== false in public registry
  // while keeping app-version.json updated for every configured tenant APK.
  const registryEntries = generatedEntries
    .filter((entry) => {
      const rawSpec = specs.find((s) => s.identity.slug === entry.slug);
      if (rawSpec?._meta?.sourceType === 'unified-spec') {
        return rawSpec.branding?.storePage?.publishedToAppStore !== false;
      }
      return true;
    })
    .map(({ apkVersionCode: _vc, apkAbsoluteUrl: _url, ...rest }) => rest);

  const genTsPath = path.join(rootDir, 'src', 'config', 'institutesRegistry.generated.ts');
  const genContent =
    `// AUTO-GENERATED by scripts/sync-institutes.mjs — DO NOT EDIT MANUALLY.\n` +
    `import type { StaticInstituteEntry } from './institutesRegistry';\n\n` +
    `export const GENERATED_ELEVATE_APK_META = ${JSON.stringify(
      { apkVersion: gradleVersionName, apkVersionCode: gradleVersionCode, apkSizeLabel: elevateSizeLabel },
      null,
      2
    )};\n\n` +
    `export const GENERATED_INSTITUTES_REGISTRY: StaticInstituteEntry[] = ${JSON.stringify(registryEntries, null, 2)};\n`;

  fs.writeFileSync(genTsPath, genContent, 'utf-8');
  console.log(`[sync-institutes] Updated src/config/institutesRegistry.generated.ts (${registryEntries.length} public institute(s))`);

  // Write public/app-version.json for native Android in-app update checking
  const tenantManifestMap = {};
  for (const entry of generatedEntries) {
    if (entry.packageName) {
      tenantManifestMap[entry.packageName] = {
        packageName: entry.packageName,
        appName: entry.name,
        versionName: entry.apkVersion,
        versionCode: entry.apkVersionCode,
        apkUrl: entry.apkAbsoluteUrl,
        sizeLabel: entry.storePage?.apkSizeLabel || elevateSizeLabel,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  const appVersionManifest = {
    primary: {
      packageName: 'com.elevate.app',
      appName: 'Elevate',
      versionName: gradleVersionName,
      versionCode: gradleVersionCode,
      apkUrl: `${APK_RELEASE_ORIGIN}/elevate.apk`,
      sizeLabel: elevateSizeLabel,
      updatedAt: new Date().toISOString(),
    },
    tenants: tenantManifestMap,
  };

  const publicDir = path.join(rootDir, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(
    path.join(publicDir, 'app-version.json'),
    JSON.stringify(appVersionManifest, null, 2) + '\n',
    'utf-8'
  );
  console.log(`[sync-institutes] Generated public/app-version.json (Elevate v${gradleVersionName} / build ${gradleVersionCode})`);

  return generatedEntries;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
) {
  const filterTarget = process.argv[2];
  syncInstitutes({ filterTarget });
}
