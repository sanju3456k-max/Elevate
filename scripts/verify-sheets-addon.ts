import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  listBatchManifestSummariesFromD1,
  type BridgeBatchCatalogSummary,
} from '../cloudflare-live-worker/src/catalogD1Service';
import type { BridgeD1Database } from '../cloudflare-live-worker/src/appsScriptBridge';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ ${msg}`);
}

async function run() {
  const addonDir = path.resolve(process.cwd(), 'scripts', 'google-apps-script', 'addon');
  const manifestRaw = fs.readFileSync(path.join(addonDir, 'appsscript.json'), 'utf8');
  const codeGs = fs.readFileSync(path.join(addonDir, 'Code.gs'), 'utf8');
  const sidebarHtml = fs.readFileSync(path.join(addonDir, 'ElevateSidebar.html'), 'utf8');

  // 1. Manifest checks
  const manifest = JSON.parse(manifestRaw);
  assert(manifest.runtimeVersion === 'V8', 'appsscript.json specifies V8 runtime');
  assert(
    Array.isArray(manifest.oauthScopes) &&
      manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets.currentonly') &&
      !manifest.oauthScopes.includes('https://www.googleapis.com/auth/spreadsheets') &&
      !manifest.oauthScopes.includes('https://www.googleapis.com/auth/drive'),
    'appsscript.json uses least-privilege spreadsheets.currentonly scope without broad Drive/Sheets scopes'
  );

  // 2. Code.gs syntax + AuthMode.NONE lifecycle test
  new vm.Script(codeGs);
  console.log('✅ Code.gs parses with zero JavaScript syntax errors');

  const menuItems: string[] = [];
  let userPropsReadCount = 0;

  const sandbox: Record<string, unknown> = {
    ScriptApp: {
      AuthMode: { NONE: 'NONE', LIMITED: 'LIMITED', FULL: 'FULL' },
    },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (k: string) => {
          userPropsReadCount += 1;
          return k === 'ELEVATE_ADDON_LAST_TEST_TITLE' ? 'Properties of Complex Numbers' : '';
        },
        setProperty: () => {},
      }),
      getScriptProperties: () => ({
        getProperty: () => '',
      }),
    },
    SpreadsheetApp: {
      getUi: () => ({
        createAddonMenu: () => {
          const menuObj: any = {
            addItem: (label: string) => {
              menuItems.push(label);
              return menuObj;
            },
            addSeparator: () => menuObj,
            addToUi: () => {},
          };
          return menuObj;
        },
      }),
    },
  };

  vm.runInNewContext(codeGs, sandbox);

  // Call onOpen with AuthMode.NONE (must NOT read PropertiesService!)
  (sandbox as any).onOpen({ authMode: 'NONE' });
  assert(userPropsReadCount === 0, 'onOpen(AuthMode.NONE) never reads PropertiesService before authorization');
  assert(menuItems.includes('Open Elevate Studio Sidebar'), 'onOpen(AuthMode.NONE) adds Open Elevate Studio Sidebar to AddonMenu');

  // Call onOpen with AuthMode.LIMITED
  menuItems.length = 0;
  (sandbox as any).onOpen({ authMode: 'LIMITED' });
  assert(userPropsReadCount > 0, 'onOpen(AuthMode.LIMITED) reads UserProperties');
  assert(
    menuItems.some((m) => m.includes('Quick Sync: Properties of Complex')),
    'onOpen(AuthMode.LIMITED) exposes Quick Sync for last selected test'
  );

  // 3. Validate ElevateSidebar.html inline <script>
  const scriptMatch = sidebarHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert(Boolean(scriptMatch && scriptMatch[1]), 'ElevateSidebar.html contains client script');
  new vm.Script(scriptMatch![1]);
  console.log('✅ ElevateSidebar.html script parses cleanly');

  // 4. Test listBatchManifestSummariesFromD1 workspace scoping & lightweight projection
  const mockDb: BridgeD1Database = {
    prepare: (sql: string) => {
      const bound: unknown[] = [];
      const stmt: any = {
        bind: (...args: unknown[]) => {
          bound.push(...args);
          return stmt;
        },
        run: async () => ({ meta: { changes: 0 } }),
        all: async () => {
          if (sql.includes('FROM batch_manifests')) {
            return {
              results: [
                {
                  batch_id: 'batch_testing_01',
                  workspace_id: 'ws_primary',
                  tests_json: JSON.stringify([
                    {
                      id: 'test_complex_01',
                      title: 'Properties of Complex Numbers',
                      topic: 'Complex Numbers',
                      paperRevision: 2,
                      timeLimitMinutes: 30,
                      questions: [{ text: 'Heavy body 1' }, { text: 'Heavy body 2' }],
                    },
                  ]),
                  updated_at: '2026-12-03T10:00:00.000Z',
                },
                {
                  batch_id: 'batch_apex_01',
                  workspace_id: 'inst_apex',
                  tests_json: JSON.stringify([
                    { id: 'test_apex_1', title: 'Apex Only Test', questionCount: 15 },
                  ]),
                  updated_at: '2026-12-03T09:00:00.000Z',
                },
              ],
            };
          }
          if (sql.includes('FROM batch_enrollments')) {
            return {
              results: [{ batch_id: 'batch_testing_01', batch_title: 'Testing' }],
            };
          }
          return { results: [] };
        },
      };
      return stmt;
    },
  };

  const primaryList: BridgeBatchCatalogSummary[] = await listBatchManifestSummariesFromD1(mockDb, 'primary');
  assert(primaryList.length === 1 && primaryList[0].batchId === 'batch_testing_01', 'Primary workspace includes ws_primary and excludes inst_apex');
  assert(primaryList[0].batchTitle === 'Testing', 'Enriches batchTitle from batch_enrollments');
  assert(
    primaryList[0].tests[0].canonicalId === 'test_complex_01__r2' &&
      primaryList[0].tests[0].questionsCount === 2 &&
      !(primaryList[0].tests[0] as any).questions,
    'Computes __r2 canonicalId, questionsCount, and strips heavy question bodies'
  );

  const apexList = await listBatchManifestSummariesFromD1(mockDb, 'inst_apex');
  assert(apexList.length === 1 && apexList[0].batchId === 'batch_apex_01', 'Custom workspaceId strictly isolates future white-label institute');

  console.log('\n🎉 All Elevate Sheets Editor Add-on verification checks passed!');
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
