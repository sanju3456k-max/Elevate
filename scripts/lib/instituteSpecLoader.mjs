import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export const SPECS_DIR_NAME = 'white-label-specs';
export const LEGACY_INSTITUTES_DIR_NAME = 'institutes';

const PKG_REGEX = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const SLUG_REGEX = /^[a-z0-9-]+$/;
const FLAVOR_REGEX = /^[a-z][a-zA-Z0-9]+$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isUnifiedSpecObject(raw) {
  return Boolean(raw && typeof raw === 'object' && raw.schemaVersion === 1 && raw.identity && raw.firebase);
}

function resolveFilePath(rootDir, baseDir, targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return '';
  if (path.isAbsolute(targetPath)) return targetPath;
  const fromBase = path.resolve(baseDir, targetPath);
  if (fs.existsSync(fromBase)) return fromBase;
  return path.resolve(rootDir, targetPath);
}

function normalizeLegacyConfig(cfg, srcDir, slugFolder, rootDir) {
  const flavorName = String(cfg.flavorName || '').trim();
  const slug = String(cfg.slug || slugFolder).trim();
  const gsPath = path.join(srcDir, 'google-services.json');
  const googleServicesJson = fs.existsSync(gsPath)
    ? JSON.parse(fs.readFileSync(gsPath, 'utf-8'))
    : null;

  const logoCandidates = ['logo.png', 'logo.jpg', 'logo.jpeg', 'logo.webp', 'logo_1024.png']
    .map((f) => path.join(srcDir, f))
    .filter((p) => fs.existsSync(p));

  return {
    schemaVersion: 1,
    _meta: {
      sourceType: 'legacy-dir',
      sourcePath: path.join(srcDir, 'config.json'),
      sourceDir: srcDir,
      rootDir,
    },
    identity: {
      instituteId: String(cfg.instituteId || '').trim(),
      slug,
      flavorName,
      appName: String(cfg.appName || '').trim(),
      applicationId: String(cfg.applicationId || '').trim(),
      ownerEmail: String(cfg.ownerEmail || '').trim().toLowerCase(),
      teamAdminEmails: Array.isArray(cfg.teamAdminEmails)
        ? cfg.teamAdminEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
        : [],
    },
    branding: {
      logoDataUrl: '',
      logoPath: logoCandidates[0] || '',
      accentColor: String(cfg.storePage?.accentColor || '#0b57d0').trim(),
      storePage: cfg.storePage && typeof cfg.storePage === 'object' ? { ...cfg.storePage } : {},
    },
    firebase: {
      webConfig: cfg.firebaseWebConfig && typeof cfg.firebaseWebConfig === 'object' ? { ...cfg.firebaseWebConfig } : {},
      googleServicesJson,
    },
    android: {
      versionName: String(cfg.apkVersion || '').trim(),
      versionCode: cfg.apkVersionCode ? Number(cfg.apkVersionCode) : undefined,
      apkDownloadUrl: String(cfg.apkDownloadUrl || `./${slug}.apk`).trim(),
      signing: {
        mode: 'shared',
        keystorePath: '',
        keystorePassword: '',
        keyAlias: '',
        keyPassword: '',
      },
    },
    backend: {
      mode: cfg.backend?.mode || 'shared',
      liveApiUrl: String(cfg.backend?.liveApiUrl || '').trim(),
      cloudflare: cfg.backend?.cloudflare && typeof cfg.backend.cloudflare === 'object' ? { ...cfg.backend.cloudflare } : {},
    },
    integrations: cfg.integrations && typeof cfg.integrations === 'object' ? { ...cfg.integrations } : {},
    features: cfg.features && typeof cfg.features === 'object' ? { ...cfg.features } : {},
    createdAt: cfg.createdAt || '2026-11-26T00:00:00.000Z',
    updatedAt: cfg.updatedAt || '2026-11-26T00:00:00.000Z',
  };
}

function normalizeUnifiedSpec(raw, sourcePath, rootDir) {
  const sourceDir = path.dirname(sourcePath);
  const id = raw.identity || {};
  const branding = raw.branding || {};
  const firebase = raw.firebase || {};
  const android = raw.android || {};
  const backend = raw.backend || {};
  const integrations = raw.integrations || {};
  const features = raw.features || {};
  const slug = String(id.slug || path.basename(sourcePath, '.institute.json')).trim();

  return {
    schemaVersion: 1,
    _meta: {
      sourceType: 'unified-spec',
      sourcePath,
      sourceDir,
      rootDir,
    },
    identity: {
      instituteId: String(id.instituteId || '').trim(),
      slug,
      flavorName: String(id.flavorName || '').trim(),
      appName: String(id.appName || '').trim(),
      applicationId: String(id.applicationId || '').trim(),
      ownerEmail: String(id.ownerEmail || '').trim().toLowerCase(),
      teamAdminEmails: Array.isArray(id.teamAdminEmails)
        ? id.teamAdminEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
        : [],
    },
    branding: {
      logoDataUrl: String(branding.logoDataUrl || '').trim(),
      logoPath: branding.logoPath ? resolveFilePath(rootDir, sourceDir, branding.logoPath) : '',
      accentColor: String(branding.accentColor || branding.storePage?.accentColor || '#0b57d0').trim(),
      storePage: {
        ...(branding.storePage && typeof branding.storePage === 'object' ? branding.storePage : {}),
        accentColor: String(branding.accentColor || branding.storePage?.accentColor || '#0b57d0').trim(),
      },
    },
    firebase: {
      webConfig: firebase.webConfig && typeof firebase.webConfig === 'object' ? { ...firebase.webConfig } : {},
      googleServicesJson: firebase.googleServicesJson || null,
    },
    android: {
      versionName: String(android.versionName || '').trim(),
      versionCode: android.versionCode ? Number(android.versionCode) : undefined,
      apkDownloadUrl: String(android.apkDownloadUrl || `./${slug}.apk`).trim(),
      signing: {
        mode: android.signing?.mode === 'custom' ? 'custom' : 'shared',
        keystorePath: android.signing?.keystorePath
          ? resolveFilePath(rootDir, sourceDir, android.signing.keystorePath)
          : '',
        keystorePassword: String(android.signing?.keystorePassword || ''),
        keyAlias: String(android.signing?.keyAlias || ''),
        keyPassword: String(android.signing?.keyPassword || ''),
      },
    },
    backend: {
      mode: backend.mode === 'isolated-worker' ? 'isolated-worker' : 'shared',
      liveApiUrl: String(backend.liveApiUrl || '').trim(),
      cloudflare: backend.cloudflare && typeof backend.cloudflare === 'object' ? { ...backend.cloudflare } : {},
    },
    integrations: {
      geminiApiKey: String(integrations.geminiApiKey || '').trim(),
      youtubeApiKey: String(integrations.youtubeApiKey || '').trim(),
      appsScriptWebhookUrl: String(integrations.appsScriptWebhookUrl || '').trim(),
      appsScriptHmacSecret: String(integrations.appsScriptHmacSecret || '').trim(),
      appsScriptEncKey: String(integrations.appsScriptEncKey || '').trim(),
    },
    features: {
      enforceAndroidOnly: Boolean(features.enforceAndroidOnly),
      featureSwitches:
        features.featureSwitches && typeof features.featureSwitches === 'object'
          ? { ...features.featureSwitches }
          : {},
    },
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export function loadSpecFromFile(filePath, { rootDir = process.cwd() } = {}) {
  const absPath = path.isAbsolute(filePath) ? filePath : path.resolve(rootDir, filePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Spec file not found: ${absPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(absPath, 'utf-8'));
  if (isUnifiedSpecObject(raw)) {
    return normalizeUnifiedSpec(raw, absPath, rootDir);
  }
  return normalizeLegacyConfig(raw, path.dirname(absPath), path.basename(path.dirname(absPath)), rootDir);
}

export function validateNormalizedSpec(spec, { requireGoogleServices = true } = {}) {
  const errors = [];
  const warnings = [];
  const id = spec.identity;

  if (!id.instituteId) errors.push('identity.instituteId is required.');
  if (!id.slug || !SLUG_REGEX.test(id.slug)) {
    errors.push(`identity.slug "${id.slug}" must be lowercase kebab-case (a-z, 0-9, -).`);
  }
  if (!id.flavorName || !FLAVOR_REGEX.test(id.flavorName) || id.flavorName === 'elevatePrimary') {
    errors.push(`identity.flavorName "${id.flavorName}" must be camelCase starting lowercase and not "elevatePrimary".`);
  }
  if (!id.appName) errors.push('identity.appName is required.');
  if (!id.applicationId || !PKG_REGEX.test(id.applicationId)) {
    errors.push(`identity.applicationId "${id.applicationId}" must be a valid Android package ID (e.g. com.institute.app).`);
  }
  if (!id.ownerEmail || !EMAIL_REGEX.test(id.ownerEmail)) {
    errors.push(`identity.ownerEmail "${id.ownerEmail}" must be a valid email address.`);
  }

  const web = spec.firebase.webConfig || {};
  if (!web.projectId || !web.apiKey || !web.appId) {
    errors.push('firebase.webConfig requires projectId, apiKey, and appId.');
  }

  const gs = spec.firebase.googleServicesJson;
  if (requireGoogleServices && !gs) {
    errors.push('firebase.googleServicesJson is missing.');
  } else if (gs) {
    const gsProjectId = gs?.project_info?.project_id;
    if (web.projectId && gsProjectId !== web.projectId) {
      errors.push(`Project ID mismatch: googleServicesJson has "${gsProjectId}", webConfig has "${web.projectId}".`);
    }
    const gsPackages = (gs?.client || [])
      .map((c) => c?.client_info?.android_client_info?.package_name)
      .filter(Boolean);
    if (id.applicationId && !gsPackages.includes(id.applicationId)) {
      errors.push(`Package mismatch: applicationId is "${id.applicationId}", googleServicesJson has [${gsPackages.join(', ')}].`);
    }
  }

  if (spec.android?.signing?.mode === 'custom') {
    const s = spec.android.signing;
    if (!s.keystorePath || !fs.existsSync(s.keystorePath)) {
      errors.push(`android.signing.mode is "custom" but keystorePath is missing or does not exist: "${s.keystorePath}".`);
    }
    if (!s.keystorePassword || !s.keyAlias || !s.keyPassword) {
      errors.push('android.signing.mode is "custom" so keystorePassword, keyAlias, and keyPassword are required.');
    }
  }

  if (spec.backend?.mode === 'isolated-worker' && !spec.backend.liveApiUrl) {
    warnings.push('backend.mode is "isolated-worker" but backend.liveApiUrl is empty; frontend will fall back to default live API config.');
  }
  if (web.oAuthClientId) {
    warnings.push(`Ensure your release keystore SHA-1 & SHA-256 are registered in Firebase Console for project "${web.projectId}" so Android Google Sign-In works.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function listAllTenantSpecs({ rootDir = process.cwd() } = {}) {
  const bySlug = new Map();
  const specsDir = path.join(rootDir, SPECS_DIR_NAME);
  if (fs.existsSync(specsDir)) {
    const files = fs
      .readdirSync(specsDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.endsWith('.institute.json') && !d.name.startsWith('_'));
    for (const f of files) {
      const spec = loadSpecFromFile(path.join(specsDir, f.name), { rootDir });
      bySlug.set(spec.identity.slug, spec);
    }
  }

  const institutesDir = path.join(rootDir, LEGACY_INSTITUTES_DIR_NAME);
  if (fs.existsSync(institutesDir)) {
    const dirs = fs
      .readdirSync(institutesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'));
    for (const d of dirs) {
      const cfgPath = path.join(institutesDir, d.name, 'config.json');
      if (!fs.existsSync(cfgPath)) continue;
      const spec = loadSpecFromFile(cfgPath, { rootDir });
      if (!bySlug.has(spec.identity.slug)) {
        bySlug.set(spec.identity.slug, spec);
      }
    }
  }

  return Array.from(bySlug.values());
}

export function resolveTenantSpec(targetArg, { rootDir = process.cwd() } = {}) {
  if (!targetArg) {
    throw new Error('Institute slug, flavorName, or spec file path is required.');
  }

  // 1. Direct path to a .json spec file
  const directCandidates = [
    path.isAbsolute(targetArg) ? targetArg : path.resolve(rootDir, targetArg),
    path.join(rootDir, SPECS_DIR_NAME, `${targetArg}.institute.json`),
    path.join(rootDir, SPECS_DIR_NAME, targetArg),
  ];
  for (const candidate of directCandidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile() && candidate.endsWith('.json')) {
      return loadSpecFromFile(candidate, { rootDir });
    }
  }

  // 2. Match by slug, flavorName, or instituteId across all loaded specs
  const all = listAllTenantSpecs({ rootDir });
  const matched = all.find(
    (s) =>
      s.identity.slug === targetArg ||
      s.identity.flavorName === targetArg ||
      s.identity.instituteId === targetArg
  );
  if (matched) return matched;

  throw new Error(
    `Institute spec not found for "${targetArg}". Checked ${SPECS_DIR_NAME}/*.institute.json and ${LEGACY_INSTITUTES_DIR_NAME}/*/config.json.`
  );
}

function normalizeLogoImage(logoInputPath, out1024Path, outWebPath) {
  const pyScript = `
from pathlib import Path
from PIL import Image, ImageFilter

src = Path(r"${logoInputPath}")
out_1024 = Path(r"${out1024Path}")
out_web = Path(r"${outWebPath}")

with Image.open(src) as img:
    rgba = img.convert("RGBA")
    w, h = rgba.size
    if w < 512 or h < 512:
        print(f"[instituteSpecLoader] WARNING: {src.name} is low-res ({w}x{h}). Prefer >= 1024x1024.")
    if w == 1024 and h == 1024 and src.suffix.lower() == ".png":
        norm_1024 = rgba
    else:
        scale = min(920 / max(1, w), 920 / max(1, h))
        nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
        resized = rgba.resize((nw, nh), Image.Resampling.LANCZOS)
        if scale > 1.0:
            resized = resized.filter(ImageFilter.UnsharpMask(radius=1.0, percent=110, threshold=3))
        norm_1024 = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
        norm_1024.paste(resized, ((1024 - nw) // 2, (1024 - nh) // 2), resized)
    norm_1024.save(out_1024, format="PNG", optimize=True)
    norm_1024.save(out_web, format="PNG", optimize=True)
`;
  try {
    execFileSync('python', ['-c', pyScript], { stdio: 'inherit' });
  } catch {
    if (!fs.existsSync(out1024Path) && fs.existsSync(logoInputPath)) {
      fs.copyFileSync(logoInputPath, out1024Path);
    }
    if (!fs.existsSync(outWebPath) && fs.existsSync(logoInputPath)) {
      fs.copyFileSync(logoInputPath, outWebPath);
    }
  }
}

export function hydrateTenantBuildDir(spec, { rootDir = process.cwd(), syncLogo = true } = {}) {
  const { flavorName, instituteId, appName, applicationId, ownerEmail, slug } = spec.identity;
  const targetTenantDir = path.join(rootDir, 'android', 'tenants', flavorName);
  const publicTenantsDir = path.join(rootDir, 'public', 'assets', 'tenants');
  fs.mkdirSync(targetTenantDir, { recursive: true });
  fs.mkdirSync(publicTenantsDir, { recursive: true });

  // 1. Write tenant.json (non-secret build metadata only)
  const tenantJson = {
    flavorName,
    instituteId,
    slug,
    appName,
    applicationId,
    ownerEmail,
    ...(spec.android?.versionName ? { versionName: spec.android.versionName } : {}),
    ...(spec.android?.versionCode ? { versionCode: spec.android.versionCode } : {}),
  };
  fs.writeFileSync(path.join(targetTenantDir, 'tenant.json'), JSON.stringify(tenantJson, null, 2) + '\n', 'utf-8');

  // 2. Write google-services.json
  if (spec.firebase.googleServicesJson) {
    fs.writeFileSync(
      path.join(targetTenantDir, 'google-services.json'),
      JSON.stringify(spec.firebase.googleServicesJson, null, 2) + '\n',
      'utf-8'
    );
  }

  // 3. Write firebase-web-config.json
  fs.writeFileSync(
    path.join(targetTenantDir, 'firebase-web-config.json'),
    JSON.stringify(spec.firebase.webConfig, null, 2) + '\n',
    'utf-8'
  );

  // 4. Write or remove per-flavor signing.properties
  const signingPropsPath = path.join(targetTenantDir, 'signing.properties');
  if (spec.android?.signing?.mode === 'custom' && spec.android.signing.keystorePath) {
    const lines = [
      `storeFile=${spec.android.signing.keystorePath.replace(/\\/g, '/')}`,
      `storePassword=${spec.android.signing.keystorePassword}`,
      `keyAlias=${spec.android.signing.keyAlias}`,
      `keyPassword=${spec.android.signing.keyPassword}`,
    ];
    fs.writeFileSync(signingPropsPath, lines.join('\n') + '\n', 'utf-8');
  } else if (fs.existsSync(signingPropsPath)) {
    fs.unlinkSync(signingPropsPath);
  }

  // 5. Hydrate logo from embedded base64 data URL or file path
  const outAndroidLogo = path.join(targetTenantDir, 'logo_1024.png');
  const outWebLogo = path.join(publicTenantsDir, `${flavorName}.png`);
  let hasLogo = fs.existsSync(outWebLogo) || fs.existsSync(outAndroidLogo);

  if (syncLogo) {
    const dataUrl = spec.branding?.logoDataUrl || '';
    const match = dataUrl.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
    if (match) {
      const rawLogoTemp = path.join(targetTenantDir, '_raw_logo_tmp.png');
      fs.writeFileSync(rawLogoTemp, Buffer.from(match[1], 'base64'));
      normalizeLogoImage(rawLogoTemp, outAndroidLogo, outWebLogo);
      try { fs.unlinkSync(rawLogoTemp); } catch {}
      hasLogo = true;
    } else if (spec.branding?.logoPath && fs.existsSync(spec.branding.logoPath)) {
      normalizeLogoImage(spec.branding.logoPath, outAndroidLogo, outWebLogo);
      hasLogo = true;
    }
  }

  return { targetTenantDir, hasLogo, logoAndroidPath: outAndroidLogo, logoWebPath: outWebLogo };
}

export function buildViteTenantEnv(spec, { hasLogo = false, isPwa = false } = {}) {
  const env = {
    ...process.env,
    VITE_INSTITUTE_ID: spec.identity.instituteId,
    VITE_INSTITUTE_NAME: spec.identity.appName,
    VITE_INSTITUTE_LOGO: hasLogo ? './assets/institute-logo.png' : '',
    VITE_OWNER_EMAIL: spec.identity.ownerEmail || 'sanju3456k@gmail.com',
    VITE_TEAM_ADMIN_EMAILS_JSON: JSON.stringify(spec.identity.teamAdminEmails || []),
    VITE_INSTITUTE_ACCENT_COLOR: spec.branding?.accentColor || '#0b57d0',
    VITE_SUPPORT_EMAIL: spec.branding?.storePage?.contactEmail || spec.identity.ownerEmail || '',
    VITE_FIREBASE_CONFIG_JSON: JSON.stringify(spec.firebase.webConfig || {}),
  };

  if (isPwa) {
    env.VITE_IS_PWA_BUILD = 'true';
  }
  if (spec.backend?.liveApiUrl) {
    env.VITE_LIVE_API_URL = spec.backend.liveApiUrl;
  }
  if (spec.integrations?.geminiApiKey) {
    env.VITE_GEMINI_API_KEY = spec.integrations.geminiApiKey;
  }
  if (spec.features?.enforceAndroidOnly === true) {
    env.VITE_ENFORCE_ANDROID_ONLY = 'true';
  } else if (spec.features?.enforceAndroidOnly === false) {
    env.VITE_ENFORCE_ANDROID_ONLY = 'false';
  }
  if (spec.features?.featureSwitches && Object.keys(spec.features.featureSwitches).length > 0) {
    env.VITE_FEATURE_SWITCHES_JSON = JSON.stringify(spec.features.featureSwitches);
  }

  return env;
}

export function extractPublicRegistryEntry(
  spec,
  { hasLogo = false, measuredSizeLabel = '', syncedScreenshots = [], gradleVersionName = '1.0', gradleVersionCode = 1, apkReleaseOrigin = '' } = {}
) {
  const { identity, branding, android, firebase } = spec;
  const storePage = {
    ...(branding.storePage && typeof branding.storePage === 'object' ? branding.storePage : {}),
    ...(branding.accentColor ? { accentColor: branding.accentColor } : {}),
    ...(measuredSizeLabel ? { apkSizeLabel: measuredSizeLabel } : {}),
    ...(syncedScreenshots.length > 0 ? { screenshots: syncedScreenshots } : {}),
  };

  const tenantApkUrlRaw =
    android.apkDownloadUrl ||
    `https://github.com/sanju3456k-max/Elevate/releases/latest/download/${identity.slug}.apk`;
  const cleanOrigin = String(apkReleaseOrigin || '').replace(/\/+$/, '');
  const tenantAbsoluteApkUrl = tenantApkUrlRaw.startsWith('http')
    ? tenantApkUrlRaw
    : `${cleanOrigin}/${tenantApkUrlRaw.replace(/^\.\//, '')}`;

  // STRICT REDACTION: never expose signing, integrations, backend.cloudflare, or googleServicesJson.
  return {
    id: identity.instituteId,
    name: identity.appName,
    slug: identity.slug,
    ...(hasLogo ? { logoUrl: `./assets/tenants/${identity.flavorName}.png` } : {}),
    ownerEmail: identity.ownerEmail,
    teamAdminEmails: identity.teamAdminEmails || [],
    packageName: identity.applicationId,
    apkVersion: String(android.versionName || gradleVersionName || '1.0'),
    apkVersionCode: Number(android.versionCode || gradleVersionCode || 1),
    apkAbsoluteUrl: tenantAbsoluteApkUrl,
    apkDownloadUrl: tenantApkUrlRaw,
    firebaseWebConfig: firebase.webConfig,
    ...(Object.keys(storePage).length > 0 ? { storePage } : {}),
    createdAt: spec.createdAt,
    updatedAt: spec.updatedAt,
  };
}
