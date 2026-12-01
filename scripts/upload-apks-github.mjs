import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const DEFAULT_TAG = process.env.GITHUB_RELEASE_TAG || 'apk-latest';

function resolveRepoSlug() {
  const fromEnv = (process.env.GITHUB_REPOSITORY || '').trim();
  if (/^[^/]+\/[^/]+$/.test(fromEnv)) return fromEnv;

  try {
    const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match = remoteUrl.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i);
    if (match?.[1]) return match[1];
  } catch {}

  return 'sanju3456k-max/Elevate';
}

async function githubApi(url, token, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Elevate-APK-Publisher/1.0',
      ...(init.headers || {}),
    },
  });
  return res;
}

async function ensureRelease(repo, tag, token, notes) {
  const tagRes = await githubApi(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    token
  );

  if (tagRes.ok) {
    const existing = await tagRes.json();
    if (notes) {
      await githubApi(`https://api.github.com/repos/${repo}/releases/${existing.id}`, token, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: notes, draft: false, prerelease: false, make_latest: 'true' }),
      }).catch(() => {});
    }
    return existing;
  }

  if (tagRes.status !== 404) {
    throw new Error(`Failed to look up release "${tag}": HTTP ${tagRes.status} ${await tagRes.text()}`);
  }

  const createRes = await githubApi(`https://api.github.com/repos/${repo}/releases`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: tag,
      name: 'Elevate Android APK Releases',
      body: notes || 'Official signed Android APK binaries for Elevate and tenant apps.',
      draft: false,
      prerelease: false,
      make_latest: 'true',
    }),
  });

  if (!createRes.ok) {
    throw new Error(`Failed to create release "${tag}": HTTP ${createRes.status} ${await createRes.text()}`);
  }
  return createRes.json();
}

function buildReleaseNotes(publicDir) {
  const manifestPath = path.join(publicDir, 'app-version.json');
  if (!fs.existsSync(manifestPath)) return '';
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    const lines = ['Automated Android APK distribution (zero Vercel bandwidth).', ''];
    if (manifest?.primary) {
      lines.push(
        `- **${manifest.primary.appName || 'Elevate'}** (\`${manifest.primary.packageName}\`): v${manifest.primary.versionName} (build ${manifest.primary.versionCode}, ${manifest.primary.sizeLabel || 'APK'})`
      );
    }
    if (manifest?.tenants && typeof manifest.tenants === 'object') {
      for (const t of Object.values(manifest.tenants)) {
        lines.push(
          `- **${t.appName}** (\`${t.packageName}\`): v${t.versionName} (build ${t.versionCode}, ${t.sizeLabel || 'APK'})`
        );
      }
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

/**
 * Publishes `public/*.apk` binaries as assets on GitHub Releases ($0, no card required).
 */
export async function publishReleasesToGitHub({
  filterFiles,
  tag = DEFAULT_TAG,
  token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim(),
} = {}) {
  if (!token) {
    throw new Error(
      'Missing GITHUB_TOKEN (or GH_TOKEN).\n' +
        'You can either:\n' +
        '  1) Push to `main` (GitHub Actions workflow `.github/workflows/release-apks.yml` publishes automatically using `secrets.GITHUB_TOKEN`), or\n' +
        '  2) Set `$env:GITHUB_TOKEN="<your_pat>"` and run `npm run apks:publish`.'
    );
  }

  const rootDir = process.cwd();
  const publicDir = path.join(rootDir, 'public');
  if (!fs.existsSync(publicDir)) {
    throw new Error(`Missing public directory: ${publicDir}`);
  }

  const apkFiles = fs
    .readdirSync(publicDir)
    .filter((name) => name.toLowerCase().endsWith('.apk'))
    .filter((name) => !filterFiles || filterFiles.length === 0 || filterFiles.includes(name))
    .sort();

  if (apkFiles.length === 0) {
    console.log('[gh-publish] No matching .apk files found in public/.');
    return [];
  }

  const repo = resolveRepoSlug();
  const notes = buildReleaseNotes(publicDir);
  console.log(`[gh-publish] Preparing release "${tag}" on ${repo}...`);
  const release = await ensureRelease(repo, tag, token, notes);
  const uploadBase = String(release.upload_url || '').replace(/\{[^}]*\}$/, '');
  const existingAssets = Array.isArray(release.assets) ? release.assets : [];

  const uploaded = [];
  for (const fileName of apkFiles) {
    const filePath = path.join(publicDir, fileName);
    const fileBytes = fs.readFileSync(filePath);
    const sizeMb = (fileBytes.byteLength / (1024 * 1024)).toFixed(2);

    const prior = existingAssets.find((a) => a.name === fileName);
    if (prior?.id) {
      const delRes = await githubApi(
        `https://api.github.com/repos/${repo}/releases/assets/${prior.id}`,
        token,
        { method: 'DELETE' }
      );
      if (!delRes.ok && delRes.status !== 404) {
        throw new Error(`Failed deleting prior asset ${fileName}: HTTP ${delRes.status}`);
      }
    }

    console.log(`[gh-publish] Uploading ${fileName} (${sizeMb} MB) -> ${repo}@${tag}...`);
    const uploadRes = await githubApi(`${uploadBase}?name=${encodeURIComponent(fileName)}`, token, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': String(fileBytes.byteLength),
      },
      body: fileBytes,
    });

    if (!uploadRes.ok) {
      throw new Error(`Failed uploading ${fileName}: HTTP ${uploadRes.status} ${await uploadRes.text()}`);
    }
    uploaded.push(fileName);
  }

  console.log(`[gh-publish] Done. Published ${uploaded.length} APK(s) to https://github.com/${repo}/releases/tag/${tag}`);
  return uploaded;
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isCliEntry) {
  const filterFiles = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
  publishReleasesToGitHub({ filterFiles }).catch((err) => {
    console.error(`[gh-publish] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
