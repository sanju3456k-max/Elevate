import fs from 'fs';
import path from 'path';
import { resolveTenantSpec } from './lib/instituteSpecLoader.mjs';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('-'));

if (!target) {
  console.error('Usage: node scripts/generate-tenant-worker.mjs <slugOrFlavorOrSpecPath>');
  process.exit(1);
}

const rootDir = process.cwd();
const spec = resolveTenantSpec(target, { rootDir });
const { flavorName: flavor, slug, ownerEmail, teamAdminEmails } = spec.identity;
const cf = spec.backend?.cloudflare || {};

const workerDir = path.join(rootDir, 'cloudflare-live-worker');
const baseWranglerPath = path.join(workerDir, 'wrangler.jsonc');
if (!fs.existsSync(baseWranglerPath)) {
  console.error(`Missing base wrangler config: ${baseWranglerPath}`);
  process.exit(1);
}

const baseWrangler = JSON.parse(fs.readFileSync(baseWranglerPath, 'utf-8'));
const workerName = cf.workerName || `${slug}-live-api`;
const d1Name = cf.d1DatabaseName || `${slug}-db`;
const d1Id = cf.d1DatabaseId || 'REPLACE_WITH_NEW_D1_DATABASE_ID';
const kvId = cf.kvNamespaceId || 'REPLACE_WITH_NEW_KV_NAMESPACE_ID';
const adminEmails = Array.from(new Set([ownerEmail, ...(teamAdminEmails || [])].filter(Boolean))).join(',');
const allowedOrigins = Array.isArray(cf.allowedOrigins) && cf.allowedOrigins.length > 0
  ? cf.allowedOrigins.join(',')
  : 'https://localhost,capacitor://localhost';

const tenantWrangler = {
  ...baseWrangler,
  name: workerName,
  main: '../../cloudflare-live-worker/src/index.ts',
  ...(cf.accountId ? { account_id: cf.accountId } : {}),
  d1_databases: [
    {
      binding: 'ELEVATE_DB',
      database_name: d1Name,
      database_id: d1Id,
      migrations_dir: '../../cloudflare-live-worker/migrations',
    },
  ],
  kv_namespaces: [
    {
      binding: 'ELEVATE_CATALOG_KV',
      id: kvId,
    },
  ],
  vars: {
    FIREBASE_PROJECT_ID: spec.firebase.webConfig.projectId || '',
    ALLOWED_ORIGINS: allowedOrigins,
    ADMIN_EMAILS: adminEmails,
  },
};

const outDir = path.join(rootDir, 'dist-tenants', flavor);
fs.mkdirSync(outDir, { recursive: true });
const outWranglerPath = path.join(outDir, 'wrangler.jsonc');
fs.writeFileSync(outWranglerPath, JSON.stringify(tenantWrangler, null, 2) + '\n', 'utf-8');

const secretCommands = [
  `# Cloudflare Worker provisioning & deploy commands for ${spec.identity.appName} (${slug})`,
  `# Run from repo root after logging in to the client's Cloudflare account: npx wrangler login`,
  ``,
  `# 1. Create D1 & KV (skip if d1DatabaseId / kvNamespaceId already filled in spec)`,
  `npx wrangler d1 create ${d1Name}`,
  `npx wrangler kv namespace create ELEVATE_CATALOG_KV`,
  ``,
  `# 2. Apply D1 migrations`,
  `npx wrangler d1 migrations apply ${d1Name} --remote --config dist-tenants/${flavor}/wrangler.jsonc`,
  ``,
  `# 3. Push optional secrets (only for enabled integrations)`,
  spec.integrations?.youtubeApiKey
    ? `echo ${spec.integrations.youtubeApiKey} | npx wrangler secret put YOUTUBE_API_KEY --config dist-tenants/${flavor}/wrangler.jsonc`
    : `# npx wrangler secret put YOUTUBE_API_KEY --config dist-tenants/${flavor}/wrangler.jsonc`,
  spec.integrations?.appsScriptHmacSecret
    ? `echo ${spec.integrations.appsScriptHmacSecret} | npx wrangler secret put APPS_SCRIPT_HMAC_SECRET --config dist-tenants/${flavor}/wrangler.jsonc`
    : `# npx wrangler secret put APPS_SCRIPT_HMAC_SECRET --config dist-tenants/${flavor}/wrangler.jsonc`,
  spec.integrations?.appsScriptEncKey
    ? `echo ${spec.integrations.appsScriptEncKey} | npx wrangler secret put APPS_SCRIPT_ENC_KEY --config dist-tenants/${flavor}/wrangler.jsonc`
    : `# npx wrangler secret put APPS_SCRIPT_ENC_KEY --config dist-tenants/${flavor}/wrangler.jsonc`,
  spec.integrations?.appsScriptWebhookUrl
    ? `echo ${spec.integrations.appsScriptWebhookUrl} | npx wrangler secret put APPS_SCRIPT_WEBHOOK_URL --config dist-tenants/${flavor}/wrangler.jsonc`
    : `# npx wrangler secret put APPS_SCRIPT_WEBHOOK_URL --config dist-tenants/${flavor}/wrangler.jsonc`,
  ``,
  `# 4. Deploy Worker`,
  `npx wrangler deploy --config dist-tenants/${flavor}/wrangler.jsonc`,
];

const outCmdsPath = path.join(outDir, 'worker-deploy-commands.txt');
fs.writeFileSync(outCmdsPath, secretCommands.join('\n') + '\n', 'utf-8');

console.log(`[${flavor}] Generated ${outWranglerPath}`);
console.log(`[${flavor}] Generated ${outCmdsPath}`);
