import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  buildViteTenantEnv,
  hydrateTenantBuildDir,
  listAllTenantSpecs,
  resolveTenantSpec,
  validateNormalizedSpec,
} from './lib/instituteSpecLoader.mjs';

const rawTarget = process.argv[2];

if (!rawTarget) {
  console.error('Usage: node scripts/build-tenant-pwa.mjs <slugOrFlavorOrSpecPath|--all>');
  process.exit(1);
}

const rootDir = process.cwd();

function buildSingleTenantPwa(spec) {
  const validation = validateNormalizedSpec(spec, { requireGoogleServices: false });
  if (!validation.valid) {
    throw new Error(`[build-tenant-pwa] Invalid spec for ${spec.identity.slug}:\n - ${validation.errors.join('\n - ')}`);
  }

  const { flavorName: flavor, slug, appName } = spec.identity;
  const pwaOutDir = path.join(rootDir, 'dist-tenants', `${slug}-pwa`);
  const { hasLogo, logoAndroidPath } = hydrateTenantBuildDir(spec, { rootDir, syncLogo: true });

  const tempLogo = path.join(rootDir, 'public', 'assets', 'institute-logo.png');
  if (hasLogo && fs.existsSync(logoAndroidPath)) {
    fs.mkdirSync(path.dirname(tempLogo), { recursive: true });
    fs.copyFileSync(logoAndroidPath, tempLogo);
  }

  console.log(`\n[${slug}] Building isolated iOS/Web PWA bundle for ${appName}...`);
  try {
    execSync(`npx vite build --outDir "${pwaOutDir}"`, {
      stdio: 'inherit',
      env: buildViteTenantEnv(spec, { hasLogo, isPwa: true }),
    });
  } finally {
    if (fs.existsSync(tempLogo)) {
      try { fs.unlinkSync(tempLogo); } catch {}
    }
  }

  // Generate per-institute PWA & Apple Touch icons inside pwaOutDir
  if (hasLogo && fs.existsSync(logoAndroidPath)) {
    const pyScript = `
from pathlib import Path
from PIL import Image

logo = Path(r"${logoAndroidPath}")
out = Path(r"${pwaOutDir}")
with Image.open(logo) as img:
    rgba = img.convert("RGBA")
    for fname, sz in [("apple-touch-icon.png", 180), ("icon-192.png", 192), ("icon-512.png", 512)]:
        bg = Image.new("RGBA", (sz, sz), (255, 255, 255, 255))
        pad = int(sz * 0.1)
        inner = sz - (pad * 2)
        fg = rgba.resize((inner, inner), Image.Resampling.LANCZOS)
        bg.paste(fg, (pad, pad), fg)
        bg.convert("RGB").save(out / fname, format="PNG", optimize=True)
    for fname, sz in [("icon-maskable-192.png", 192), ("icon-maskable-512.png", 512)]:
        bg = Image.new("RGBA", (sz, sz), (255, 255, 255, 255))
        pad = int(sz * 0.16)
        inner = sz - (pad * 2)
        fg = rgba.resize((inner, inner), Image.Resampling.LANCZOS)
        bg.paste(fg, (pad, pad), fg)
        bg.convert("RGB").save(out / fname, format="PNG", optimize=True)
`;
    execFileSync('python', ['-c', pyScript], { stdio: 'inherit' });
  }

  const safeName = appName || 'Institute App';
  const shortName = safeName.length > 14 ? safeName.slice(0, 14).trim() : safeName;
  const accentColor = spec.branding?.accentColor || '#ffffff';
  const manifest = {
    name: safeName,
    short_name: shortName,
    description: spec.branding?.storePage?.tagline || `${safeName} — Mock Tests, OMR Studio & Notes`,
    start_url: '/',
    scope: '/',
    id: `/${slug}`,
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'any',
    background_color: '#ffffff',
    theme_color: accentColor === '#ffffff' ? '#ffffff' : accentColor,
    lang: 'en',
    dir: 'ltr',
    prefer_related_applications: false,
    icons: [
      { src: '/icon-192.png?v=17', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png?v=17', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-192.png?v=17', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icon-maskable-512.png?v=17', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
  fs.writeFileSync(path.join(pwaOutDir, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));

  const indexPath = path.join(pwaOutDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    let html = fs.readFileSync(indexPath, 'utf-8');
    const escapedName = safeName.replace(/[<>&"]/g, '');
    html = html
      .replace(/<title>.*?<\/title>/, `<title>${escapedName} — Mock Tests, OMR Studio & Notes</title>`)
      .replace(
        /<meta name="apple-mobile-web-app-title" content="[^"]*"\s*\/>/,
        `<meta name="apple-mobile-web-app-title" content="${escapedName}" />`
      )
      .replace(
        /<meta name="application-name" content="[^"]*"\s*\/>/,
        `<meta name="application-name" content="${escapedName}" />`
      )
      .replace(
        /<meta property="og:title" content="[^"]*"\s*\/>/,
        `<meta property="og:title" content="${escapedName} — Mock Tests, OMR Studio & Notes" />`
      );
    fs.writeFileSync(indexPath, html);
    fs.copyFileSync(indexPath, path.join(pwaOutDir, '404.html'));
  }

  fs.writeFileSync(
    path.join(pwaOutDir, 'vercel.json'),
    JSON.stringify({ rewrites: [{ source: '/(.*)', destination: '/index.html' }] }, null, 2)
  );

  ['elevate.apk', 'elevate.apk.idsig', 'server.js'].forEach((f) => {
    const p = path.join(pwaOutDir, f);
    if (fs.existsSync(p)) {
      try { fs.unlinkSync(p); } catch {}
    }
  });

  console.log(`[${flavor}] PWA ready at: ${pwaOutDir}`);
}

if (rawTarget === '--all') {
  const allSpecs = listAllTenantSpecs({ rootDir });
  for (const spec of allSpecs) {
    buildSingleTenantPwa(spec);
  }
} else {
  const spec = resolveTenantSpec(rawTarget, { rootDir });
  buildSingleTenantPwa(spec);
}
