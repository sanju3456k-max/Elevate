import { exec } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {
  listAllTenantSpecs,
  resolveTenantSpec,
  SPECS_DIR_NAME,
  validateNormalizedSpec,
} from './lib/instituteSpecLoader.mjs';

const rootDir = process.cwd();
const PORT = Number(process.env.PORT || 4179);
const noOpen = process.argv.includes('--no-open');
const htmlPath = path.join(rootDir, 'scripts', 'white-label-form.html');

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) {
        reject(new Error('Payload exceeds 15MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function toNormalizedForValidation(raw) {
  return {
    schemaVersion: 1,
    _meta: { sourceType: 'unified-spec', sourcePath: '', sourceDir: rootDir, rootDir },
    identity: {
      instituteId: String(raw?.identity?.instituteId || '').trim(),
      slug: String(raw?.identity?.slug || '').trim(),
      flavorName: String(raw?.identity?.flavorName || '').trim(),
      appName: String(raw?.identity?.appName || '').trim(),
      applicationId: String(raw?.identity?.applicationId || '').trim(),
      ownerEmail: String(raw?.identity?.ownerEmail || '').trim().toLowerCase(),
      teamAdminEmails: Array.isArray(raw?.identity?.teamAdminEmails) ? raw.identity.teamAdminEmails : [],
    },
    branding: raw?.branding || {},
    firebase: {
      webConfig: raw?.firebase?.webConfig || {},
      googleServicesJson: raw?.firebase?.googleServicesJson || null,
    },
    android: raw?.android || {},
    backend: raw?.backend || {},
    integrations: raw?.integrations || {},
    features: raw?.features || {},
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(htmlPath, 'utf-8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/specs') {
    const specs = listAllTenantSpecs({ rootDir }).map((s) => ({
      slug: s.identity.slug,
      flavorName: s.identity.flavorName,
      appName: s.identity.appName,
      applicationId: s.identity.applicationId,
      sourceType: s._meta.sourceType,
    }));
    sendJson(res, 200, { specs });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/spec') {
    const target = url.searchParams.get('target') || '';
    try {
      const spec = resolveTenantSpec(target, { rootDir });
      // Embed logoPath as data URL when loading a legacy institute into the form UI
      if (!spec.branding.logoDataUrl && spec.branding.logoPath && fs.existsSync(spec.branding.logoPath)) {
        const ext = path.extname(spec.branding.logoPath).toLowerCase().replace('.', '') || 'png';
        const mime = ext === 'jpg' ? 'jpeg' : ext;
        const b64 = fs.readFileSync(spec.branding.logoPath).toString('base64');
        spec.branding.logoDataUrl = `data:image/${mime};base64,${b64}`;
      }
      const { _meta, ...clean } = spec;
      sendJson(res, 200, { spec: clean });
    } catch (err) {
      sendJson(res, 404, { error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/validate') {
    try {
      const raw = await readBody(req);
      const validation = validateNormalizedSpec(toNormalizedForValidation(raw), {
        requireGoogleServices: true,
      });
      sendJson(res, 200, validation);
    } catch (err) {
      sendJson(res, 400, { valid: false, errors: [err.message], warnings: [] });
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/save') {
    try {
      const raw = await readBody(req);
      const normalized = toNormalizedForValidation(raw);
      const validation = validateNormalizedSpec(normalized, { requireGoogleServices: true });
      if (!validation.valid) {
        sendJson(res, 400, validation);
        return;
      }

      const specsDir = path.join(rootDir, SPECS_DIR_NAME);
      fs.mkdirSync(specsDir, { recursive: true });
      const slug = normalized.identity.slug;
      const outPath = path.join(specsDir, `${slug}.institute.json`);
      const now = new Date().toISOString();
      const toWrite = {
        $schema: './institute.schema.json',
        schemaVersion: 1,
        ...raw,
        createdAt: raw.createdAt || now,
        updatedAt: now,
      };
      fs.writeFileSync(outPath, JSON.stringify(toWrite, null, 2) + '\n', 'utf-8');
      sendJson(res, 200, {
        ok: true,
        savedPath: path.relative(rootDir, outPath).replace(/\\/g, '/'),
        buildCommand: `npm run tenant:build -- ${slug} --all-targets`,
        apkReleaseCommand: `npm run tenant:build -- ${slug} --apk --release`,
        warnings: validation.warnings,
      });
    } catch (err) {
      sendJson(res, 400, { ok: false, errors: [err.message] });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`\n[Elevate White-Label Form] Running at ${url}`);
  console.log(`Press Ctrl+C to stop.\n`);
  if (!noOpen) {
    const cmd =
      process.platform === 'win32'
        ? `start "" "${url}"`
        : process.platform === 'darwin'
        ? `open "${url}"`
        : `xdg-open "${url}"`;
    exec(cmd, () => {});
  }
});
