// Minimal browser storage/window shims for Node CLI verification before dynamic imports
const localStore: Record<string, string> = {};
const sessionStore: Record<string, string> = {};

function createStorageMock(backing: Record<string, string>) {
  return {
    getItem: (k: string) => (k in backing ? backing[k] : null),
    setItem: (k: string, v: string) => {
      backing[k] = String(v);
    },
    removeItem: (k: string) => {
      delete backing[k];
    },
    clear: () => {
      Object.keys(backing).forEach((k) => delete backing[k]);
    },
    key: (i: number) => Object.keys(backing)[i] ?? null,
    get length() {
      return Object.keys(backing).length;
    },
  };
}

(globalThis as any).localStorage = createStorageMock(localStore);
(globalThis as any).sessionStorage = createStorageMock(sessionStore);
if (!(globalThis as any).window) {
  (globalThis as any).window = {
    localStorage: (globalThis as any).localStorage,
    sessionStorage: (globalThis as any).sessionStorage,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}
if (!(globalThis as any).document) {
  (globalThis as any).document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: 'visible',
  };
}
if (!(globalThis as any).CustomEvent) {
  (globalThis as any).CustomEvent = class CustomEvent {
    type: string;
    detail: any;
    constructor(type: string, init?: { detail?: any }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}
(globalThis as any).localStorage.setItem('elevate_offline_local_only_mode', 'true');

import type { PerTestCohortAnalytics } from '../src/lib/masterAccount';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ ${msg}`);
}

const sampleAnalytics: PerTestCohortAnalytics = {
  testId: 'test_jee_mock_01',
  testTitle: 'JEE Main Full Mock #1, Calculus & Algebra',
  totalAttempts: 3,
  uniqueStudentsCount: 2,
  averageScore: 76.67,
  averagePercentage: 76.7,
  highestScore: 95,
  averageTimeSeconds: 1845,
  onlineAttemptsCount: 2,
  omrAttemptsCount: 1,
  studentRows: [
    {
      attemptId: 'att_1',
      studentId: 'stu_1',
      studentName: 'Aarav, Sharma',
      studentEmail: 'aarav@example.com',
      isGuest: false,
      attemptMode: 'online',
      score: 95,
      totalPoints: 100,
      percentage: 95,
      timeSpentSeconds: 1625,
      completedAt: '2026-12-03T10:15:00.000Z',
      wrongQuestionNumbers: [12],
      unattemptedQuestionNumbers: [],
      flaggedQuestionNumbers: [4, 12],
    },
    {
      attemptId: 'att_2',
      studentId: 'stu_2',
      studentName: 'Guest Candidate',
      studentEmail: undefined,
      isGuest: true,
      attemptMode: 'omr',
      score: 65,
      totalPoints: 100,
      percentage: 65,
      timeSpentSeconds: 2065,
      completedAt: '2026-12-03T11:00:00.000Z',
      wrongQuestionNumbers: [3, 12, 18],
      unattemptedQuestionNumbers: [25],
      flaggedQuestionNumbers: [],
    },
  ],
  questionErrorStats: [
    {
      questionIndex: 11,
      questionNumber: 12,
      wrongCount: 2,
      unattemptedCount: 0,
      correctCount: 0,
      totalAttempts: 2,
      errorRatePercentage: 100,
    },
    {
      questionIndex: 2,
      questionNumber: 3,
      wrongCount: 1,
      unattemptedCount: 0,
      correctCount: 1,
      totalAttempts: 2,
      errorRatePercentage: 50,
    },
  ],
};

async function run() {
  const { isFeatureEnabled } = await import('../src/config/featureSwitches');
  const {
    buildTestReportSheetData,
    buildCsvReportContent,
    exportCohortReportToGoogleSheets,
    getLinkedTestSheetRecord,
  } = await import('../src/lib/googleSheetsReportService');

  assert(isFeatureEnabled('MASTER_SHEETS_EXPORT') === true, 'MASTER_SHEETS_EXPORT switch is enabled');
  assert(isFeatureEnabled('MASTER_SHEETS_LINKED_SYNC') === true, 'MASTER_SHEETS_LINKED_SYNC switch is enabled');
  assert(isFeatureEnabled('MASTER_APPS_SCRIPT_BRIDGE') === true, 'MASTER_APPS_SCRIPT_BRIDGE switch is enabled');

  // 1. Test pure transformer buildTestReportSheetData
  const filteredOnlyTop = sampleAnalytics.studentRows.slice(0, 1);
  const sheetData = buildTestReportSheetData(sampleAnalytics, {
    filterLabel: 'Batch A | Tier: top',
    rows: filteredOnlyTop,
  });

  assert(sheetData.title.includes('JEE Main Full Mock #1, Calculus & Algebra - Report'), 'Sheet title contains test title & Report suffix');
  assert(sheetData.summaryRows[0][0] === 'Metric' && sheetData.summaryRows[0][1] === 'Value', 'Summary tab starts with Metric/Value header');
  assert(
    sheetData.summaryRows.some((r) => r[0] === 'Batch / Filter Context' && r[1] === 'Batch A | Tier: top'),
    'Summary tab captures active filter context'
  );
  assert(sheetData.studentRows.length === 2, 'Student Performance tab has header + 1 exported student');
  assert(sheetData.studentRows[1][0] === 1 && sheetData.studentRows[1][8] === '27m 05s', 'Student row computes 1-based rank and mm ss duration');

  // 2. Test CSV escaping & multi-section content
  const csv = buildCsvReportContent(sampleAnalytics, { filterLabel: 'All Batches' });
  assert(csv.includes('"Aarav, Sharma"'), 'CSV properly escapes commas inside student names');
  assert(csv.includes('--- Cohort Summary ---') && csv.includes('--- Question Error Analysis ---'), 'CSV includes cohort summary and question error breakdown');

  // 3. Test primary Sheets create + linked update in place + missing-tab recovery + 404 recreate + CSV fallback PATCH
  const originalFetch = globalThis.fetch;
  const recordedCalls: Array<{ url: string; method: string; body?: string }> = [];
  let mockAppDataJson = '';
  let mockSheet123Trashed = false;
  let mockSheet123MissingTabs = false;
  let sheetsApiDisabled = false;

  (globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method || 'GET').toUpperCase();
    let body: string | undefined;
    if (typeof init?.body === 'string') {
      body = init.body;
    } else if (init?.body) {
      body = await new Response(init.body as any).text().catch(() => undefined);
    }
    recordedCalls.push({ url, method, body });

    // AppDataFolder search
    if (url.includes('spaces=appDataFolder') && method === 'GET') {
      return new Response(
        JSON.stringify({ files: mockAppDataJson ? [{ id: 'appdata_linked_1' }] : [] }),
        { status: 200 }
      );
    }
    if (url.includes('/files/appdata_linked_1?alt=media') && method === 'GET') {
      return new Response(mockAppDataJson || '{}', { status: 200 });
    }
    if (url.includes('/upload/drive/v3/files/appdata_linked_1') && method === 'PATCH') {
      mockAppDataJson = body || '{}';
      return new Response(JSON.stringify({ id: 'appdata_linked_1' }), { status: 200 });
    }
    if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart') && method === 'POST') {
      if (body?.includes('elevate_linked_report_sheets.json')) {
        const parts = body.split('\r\n\r\n');
        mockAppDataJson = parts[parts.length - 1]?.split('\r\n--')[0] || '{}';
        return new Response(JSON.stringify({ id: 'appdata_linked_1', name: 'elevate_linked_report_sheets.json' }), { status: 200 });
      }
      if (sheetsApiDisabled) {
        return new Response(
          JSON.stringify({
            id: 'fallback_sheet_456',
            name: 'Fallback Sheet',
            webViewLink: 'https://docs.google.com/spreadsheets/d/fallback_sheet_456/edit',
          }),
          { status: 200 }
        );
      }
    }
    if (url.includes('/upload/drive/v3/files/fallback_sheet_456') && method === 'PATCH') {
      return new Response(
        JSON.stringify({
          id: 'fallback_sheet_456',
          name: 'Updated Fallback Sheet',
          webViewLink: 'https://docs.google.com/spreadsheets/d/fallback_sheet_456/edit',
        }),
        { status: 200 }
      );
    }

    // Drive active check for sheet_123 / sheet_recreated / fallback_sheet_456
    if (url.includes('/drive/v3/files/sheet_123?fields=id,trashed') && method === 'GET') {
      return new Response(JSON.stringify({ id: 'sheet_123', trashed: mockSheet123Trashed }), { status: 200 });
    }
    if (url.includes('/drive/v3/files/fallback_sheet_456?fields=id,trashed') && method === 'GET') {
      return new Response(JSON.stringify({ id: 'fallback_sheet_456', trashed: false }), { status: 200 });
    }
    if (url.includes('/drive/v3/files/sheet_123?fields=parents') && method === 'GET') {
      return new Response(JSON.stringify({ parents: ['root'] }), { status: 200 });
    }
    if (url.includes('/drive/v3/files/sheet_recreated?fields=parents') && method === 'GET') {
      return new Response(JSON.stringify({ parents: ['root'] }), { status: 200 });
    }

    // Drive folder queries ("Elevate Studio" and "Test Reports")
    if (url.startsWith('https://www.googleapis.com/drive/v3/files?') && method === 'GET') {
      if (url.includes('Elevate+Studio') || url.includes('Elevate%20Studio')) {
        return new Response(JSON.stringify({ files: [{ id: 'folder_root_1', name: 'Elevate Studio' }] }), { status: 200 });
      }
      if (url.includes('Test+Reports') || url.includes('Test%20Reports')) {
        return new Response(JSON.stringify({ files: [{ id: 'folder_reports_1', name: 'Test Reports' }] }), { status: 200 });
      }
    }

    // moveDriveFileToFolder PATCH
    if (url.startsWith('https://www.googleapis.com/drive/v3/files/sheet_') && method === 'PATCH') {
      return new Response(JSON.stringify({ id: 'sheet_123', parents: ['folder_reports_1'] }), { status: 200 });
    }

    // Sheets create
    if (url === 'https://sheets.googleapis.com/v4/spreadsheets' && method === 'POST') {
      if (sheetsApiDisabled) {
        return new Response(
          JSON.stringify({
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              message: 'Google Sheets API has not been used in project 123456 before or it is disabled.',
              details: [{ reason: 'SERVICE_DISABLED', metadata: { service: 'sheets.googleapis.com' } }],
            },
          }),
          { status: 403 }
        );
      }
      const nextId = mockSheet123Trashed ? 'sheet_recreated' : 'sheet_123';
      return new Response(
        JSON.stringify({
          spreadsheetId: nextId,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${nextId}/edit`,
          sheets: [
            { properties: { sheetId: 10, title: 'Summary' } },
            { properties: { sheetId: 11, title: 'Student Performance' } },
            { properties: { sheetId: 12, title: 'Question Error Analysis' } },
          ],
        }),
        { status: 200 }
      );
    }

    // Sheets GET inspect existing linked sheet
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/fallback_sheet_456?') && method === 'GET') {
      if (sheetsApiDisabled) {
        return new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }), { status: 403 });
      }
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/sheet_123?') && method === 'GET') {
      return new Response(
        JSON.stringify({
          spreadsheetId: 'sheet_123',
          spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_123/edit',
          properties: { title: sheetData.title },
          sheets: mockSheet123MissingTabs
            ? [{ properties: { sheetId: 1, title: 'Sheet1' } }]
            : [
                { properties: { sheetId: 10, title: 'Summary' } },
                { properties: { sheetId: 11, title: 'Student Performance' } },
                { properties: { sheetId: 12, title: 'Question Error Analysis' } },
              ],
        }),
        { status: 200 }
      );
    }

    // Sheets values:batchClear
    if (url.includes('/values:batchClear') && method === 'POST') {
      return new Response(JSON.stringify({ clearedRanges: ['Summary!A:Z'] }), { status: 200 });
    }

    // Sheets values:batchUpdate
    if (url.includes('/values:batchUpdate') && method === 'POST') {
      return new Response(JSON.stringify({ spreadsheetId: 'sheet_123', totalUpdatedRows: 20 }), { status: 200 });
    }

    // Sheets formatting / addSheet :batchUpdate
    if (url.includes(':batchUpdate') && method === 'POST') {
      const parsed = body ? JSON.parse(body) : {};
      const replies = (parsed.requests || []).map((r: any, idx: number) =>
        r.addSheet ? { addSheet: { properties: { sheetId: 200 + idx, title: r.addSheet.properties.title } } } : {}
      );
      return new Response(JSON.stringify({ spreadsheetId: 'sheet_123', replies }), { status: 200 });
    }

    throw new Error(`Unexpected mocked fetch call: ${method} ${url}`);
  };

  try {
    // 3A. First click -> creates & links sheet_123
    const firstRes = await exportCohortReportToGoogleSheets(sampleAnalytics, {
      accessToken: 'mock_drive_token_1',
      filterLabel: 'Testing Batch',
      workspaceId: 'ws_primary',
    });
    assert(firstRes.spreadsheetId === 'sheet_123', 'First export created sheet_123');
    assert(firstRes.updatedExisting === false, 'First export marks updatedExisting=false');
    assert(getLinkedTestSheetRecord(sampleAnalytics.testId, 'ws_primary')?.spreadsheetId === 'sheet_123', 'Linked record saved in localStorage');
    assert(mockAppDataJson.includes('sheet_123'), 'Linked record synced to Drive appDataFolder');

    // 3B. Second click -> updates sheet_123 in place & clears stale rows
    recordedCalls.length = 0;
    mockSheet123MissingTabs = true; // Simulate missing tabs recovery
    const secondRes = await exportCohortReportToGoogleSheets(sampleAnalytics, {
      accessToken: 'mock_drive_token_1',
      filterLabel: 'Batch A Updated',
      workspaceId: 'ws_primary',
    });
    assert(secondRes.spreadsheetId === 'sheet_123', 'Second export reused exact same spreadsheetId');
    assert(secondRes.updatedExisting === true, 'Second export marks updatedExisting=true');
    assert(
      recordedCalls.some((c) => c.url.includes('sheet_123:batchUpdate') && c.body?.includes('addSheet')),
      'Linked sync auto-created missing tabs via addSheet before writing'
    );
    assert(
      recordedCalls.some((c) => c.url.includes('sheet_123/values:batchClear')),
      'Linked sync called values:batchClear to prevent stale trailing rows'
    );

    // 3C. Trashed sheet in Drive -> cleanly recreates & updates link
    recordedCalls.length = 0;
    mockSheet123Trashed = true;
    const thirdRes = await exportCohortReportToGoogleSheets(sampleAnalytics, {
      accessToken: 'mock_drive_token_1',
      workspaceId: 'ws_primary',
    });
    assert(thirdRes.spreadsheetId === 'sheet_recreated', 'Trashed linked sheet cleanly recreated');
    assert(thirdRes.updatedExisting === false && thirdRes.recreatedAfterMissing === true, 'Flags recreatedAfterMissing=true when recovering from trashed sheet');
    assert(getLinkedTestSheetRecord(sampleAnalytics.testId, 'ws_primary')?.spreadsheetId === 'sheet_recreated', 'Registry updated to recreated spreadsheetId');

    // 3D. 403 SERVICE_DISABLED fallback create + linked in-place CSV PATCH update
    sheetsApiDisabled = true;
    recordedCalls.length = 0;
    const fallbackCreate = await exportCohortReportToGoogleSheets(sampleAnalytics, {
      accessToken: 'mock_drive_token_fallback',
      workspaceId: 'ws_csv_test',
    });
    assert(fallbackCreate.usedCsvFallback === true && fallbackCreate.spreadsheetId === 'fallback_sheet_456', '403 fallback created Drive spreadsheet');

    recordedCalls.length = 0;
    const fallbackUpdate = await exportCohortReportToGoogleSheets(sampleAnalytics, {
      accessToken: 'mock_drive_token_fallback',
      workspaceId: 'ws_csv_test',
    });
    assert(fallbackUpdate.updatedExisting === true && fallbackUpdate.spreadsheetId === 'fallback_sheet_456', 'Second CSV fallback call updated linked sheet in place via PATCH');
    assert(
      recordedCalls.some((c) => c.method === 'PATCH' && c.url.includes('fallback_sheet_456')),
      'Used Drive multipart PATCH to update CSV spreadsheet in place'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('\n🎉 All Linked Google Sheets Export & Sync verification checks passed!');
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
