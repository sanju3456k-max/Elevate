import { isFeatureEnabled } from '../config/featureSwitches';
import { connectGoogleDrive, ensureValidGoogleDriveToken } from './firebase';
import {
  authedDriveFetch,
  formatGoogleDriveError,
  getOrCreateTestReportsFolder,
  moveDriveFileToFolder,
  readAppDataJsonFile,
  writeAppDataJsonFile,
} from './googleWorkspace';
import { PerTestCohortAnalytics, StudentAttemptRow } from './masterAccount';

export interface ExportTestReportOptions {
  filterLabel?: string;
  rows?: StudentAttemptRow[];
  preferredEmail?: string;
  accessToken?: string;
  workspaceId?: string;
  forceNewSheet?: boolean;
}

export interface LinkedTestSheetRecord {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  lastSyncedAt: string;
  usedCsvFallback: boolean;
}

export interface TestReportSheetData {
  title: string;
  summaryRows: Array<Array<string | number>>;
  studentRows: Array<Array<string | number>>;
  questionErrorRows: Array<Array<string | number>>;
}

export interface GoogleSheetsReportExportResult {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  exportedStudentsCount: number;
  usedCsvFallback: boolean;
  updatedExisting: boolean;
  recreatedAfterMissing?: boolean;
}

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_MULTIPART_UPLOAD_URL =
  'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink';
const LINKED_SHEETS_STORAGE_KEY = 'elevate_linked_report_sheets_v1';
const LINKED_SHEETS_APPDATA_FILENAME = 'elevate_linked_report_sheets.json';

const SHEET_NAMES = {
  SUMMARY: 'Summary',
  STUDENTS: 'Student Performance',
  QUESTIONS: 'Question Error Analysis',
} as const;

const REQUIRED_SHEET_TABS = [
  SHEET_NAMES.SUMMARY,
  SHEET_NAMES.STUDENTS,
  SHEET_NAMES.QUESTIONS,
] as const;

export function buildLinkedSheetScopeKey(testId: string, workspaceId?: string): string {
  const ws = (workspaceId || 'primary').trim() || 'primary';
  return `${ws}::${testId}`;
}

function readLocalLinkedSheetsMap(): Record<string, LinkedTestSheetRecord> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LINKED_SHEETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, LinkedTestSheetRecord>) : {};
  } catch {
    return {};
  }
}

function writeLocalLinkedSheetsMap(map: Record<string, LinkedTestSheetRecord>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LINKED_SHEETS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore restricted storage environments
  }
}

function mergeLinkedSheetsMaps(
  localMap: Record<string, LinkedTestSheetRecord>,
  remoteMap: Record<string, LinkedTestSheetRecord> | null
): Record<string, LinkedTestSheetRecord> {
  if (!remoteMap) return { ...localMap };
  const merged: Record<string, LinkedTestSheetRecord> = { ...remoteMap };
  for (const [k, localRec] of Object.entries(localMap)) {
    const remoteRec = merged[k];
    if (!remoteRec || (localRec.lastSyncedAt || '') >= (remoteRec.lastSyncedAt || '')) {
      merged[k] = localRec;
    }
  }
  return merged;
}

export function getLinkedTestSheetRecord(
  testId: string,
  workspaceId?: string
): LinkedTestSheetRecord | null {
  if (!testId) return null;
  const map = readLocalLinkedSheetsMap();
  return map[buildLinkedSheetScopeKey(testId, workspaceId)] || null;
}

export async function syncLinkedTestSheetsFromDrive(
  accessToken: string
): Promise<Record<string, LinkedTestSheetRecord>> {
  const localMap = readLocalLinkedSheetsMap();
  const remoteMap = await readAppDataJsonFile<Record<string, LinkedTestSheetRecord>>(
    accessToken,
    LINKED_SHEETS_APPDATA_FILENAME
  );
  const merged = mergeLinkedSheetsMaps(localMap, remoteMap);
  writeLocalLinkedSheetsMap(merged);
  return merged;
}

async function persistLinkedTestSheetRecord(
  scopeKey: string,
  record: LinkedTestSheetRecord | null,
  accessToken: string
): Promise<void> {
  const current = await syncLinkedTestSheetsFromDrive(accessToken).catch(() => readLocalLinkedSheetsMap());
  const next = { ...current };
  if (record) {
    next[scopeKey] = record;
  } else {
    delete next[scopeKey];
  }
  writeLocalLinkedSheetsMap(next);
  await writeAppDataJsonFile(accessToken, LINKED_SHEETS_APPDATA_FILENAME, next).catch(() => false);
}

function formatDurationMmSs(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds || 0));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeSheetTitle(rawTitle: string): string {
  const cleaned = (rawTitle || 'Untitled Test')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const dateStamp = new Date().toISOString().slice(0, 10);
  const maxBaseLen = 70;
  const base = cleaned.length > maxBaseLen ? `${cleaned.slice(0, maxBaseLen).trim()}...` : cleaned;
  return `${base} - Report (${dateStamp})`;
}

/**
 * Pure transformer that prepares the 3 structured worksheets for a test cohort report.
 */
export function buildTestReportSheetData(
  analytics: PerTestCohortAnalytics,
  options?: { filterLabel?: string; rows?: StudentAttemptRow[] }
): TestReportSheetData {
  const rows = options?.rows ?? analytics.studentRows;
  const filterLabel = options?.filterLabel?.trim() || 'All Students (No Filter)';
  const exportedCount = rows.length;
  const exportedAvgPct =
    exportedCount > 0
      ? Number((rows.reduce((sum, r) => sum + (r.percentage || 0), 0) / exportedCount).toFixed(1))
      : 0;
  const exportedAvgScore =
    exportedCount > 0
      ? Number((rows.reduce((sum, r) => sum + (r.score || 0), 0) / exportedCount).toFixed(2))
      : 0;
  const exportedHighestScore =
    exportedCount > 0 ? Math.max(...rows.map((r) => r.score || 0)) : 0;

  const summaryRows: Array<Array<string | number>> = [
    ['Metric', 'Value'],
    ['Test Title', analytics.testTitle],
    ['Test ID', analytics.testId],
    ['Generated At', new Date().toLocaleString()],
    ['Batch / Filter Context', filterLabel],
    ['Exported Attempts', exportedCount],
    ['Total Cohort Attempts', analytics.totalAttempts],
    ['Unique Students (Cohort)', analytics.uniqueStudentsCount],
    ['Exported Average Score', exportedAvgScore],
    ['Exported Average Accuracy (%)', exportedAvgPct],
    ['Exported Highest Score', exportedHighestScore],
    ['Cohort Average Score', Number((analytics.averageScore || 0).toFixed(2))],
    ['Cohort Average Accuracy (%)', Number((analytics.averagePercentage || 0).toFixed(1))],
    ['Cohort Highest Score', analytics.highestScore],
    ['Cohort Average Time', formatDurationMmSs(analytics.averageTimeSeconds)],
    ['Online Attempts (Cohort)', analytics.onlineAttemptsCount],
    ['OMR Attempts (Cohort)', analytics.omrAttemptsCount],
  ];

  const studentRows: Array<Array<string | number>> = [
    [
      'Rank',
      'Student Name',
      'Email / Contact',
      'Attempt Mode',
      'Audience',
      'Score',
      'Total Points',
      'Accuracy (%)',
      'Time Spent',
      'Time (sec)',
      'Wrong Qs',
      'Unattempted Qs',
      'Flagged Qs',
      'Completed At',
    ],
    ...rows.map((row, idx) => [
      idx + 1,
      row.studentName || 'Student',
      row.studentEmail || 'N/A',
      row.attemptMode.toUpperCase(),
      row.isGuest ? 'Guest' : 'Enrolled / Registered',
      row.score,
      row.totalPoints,
      Number((row.percentage || 0).toFixed(1)),
      formatDurationMmSs(row.timeSpentSeconds),
      Math.round(row.timeSpentSeconds || 0),
      row.wrongQuestionNumbers.length > 0 ? row.wrongQuestionNumbers.join('; ') : 'None',
      row.unattemptedQuestionNumbers.length > 0 ? row.unattemptedQuestionNumbers.join('; ') : 'None',
      row.flaggedQuestionNumbers.length > 0 ? row.flaggedQuestionNumbers.join('; ') : 'None',
      row.completedAt ? new Date(row.completedAt).toLocaleString() : '',
    ]),
  ];

  const questionErrorRows: Array<Array<string | number>> = [
    [
      'Question #',
      'Correct Count',
      'Wrong Count',
      'Unattempted Count',
      'Total Attempts',
      'Error Rate (%)',
    ],
    ...(analytics.questionErrorStats || []).map((q) => [
      `Q${q.questionNumber}`,
      q.correctCount,
      q.wrongCount,
      q.unattemptedCount,
      q.totalAttempts,
      Number((q.errorRatePercentage || 0).toFixed(1)),
    ]),
  ];

  return {
    title: sanitizeSheetTitle(analytics.testTitle),
    summaryRows,
    studentRows,
    questionErrorRows,
  };
}

/**
 * Generates CSV content used when falling back to Drive CSV-to-Spreadsheet conversion.
 */
export function buildCsvReportContent(
  analytics: PerTestCohortAnalytics,
  options?: { filterLabel?: string; rows?: StudentAttemptRow[] }
): string {
  const data = buildTestReportSheetData(analytics, options);
  const lines: string[] = [];

  for (const row of data.studentRows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }

  lines.push('');
  lines.push(['--- Cohort Summary ---', ''].map(escapeCsvCell).join(','));
  for (const row of data.summaryRows.slice(1)) {
    lines.push(row.map(escapeCsvCell).join(','));
  }

  if (data.questionErrorRows.length > 1) {
    lines.push('');
    lines.push(['--- Question Error Analysis ---'].map(escapeCsvCell).join(','));
    for (const row of data.questionErrorRows) {
      lines.push(row.map(escapeCsvCell).join(','));
    }
  }

  return `\uFEFF${lines.join('\n')}`;
}

function isSheetsApiDisabledError(status: number, bodyText: string): boolean {
  if (status !== 403 && status !== 404) return false;
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('service_disabled') ||
    lower.includes('accessnotconfigured') ||
    lower.includes('sheets.googleapis.com') ||
    lower.includes('has not been used in project') ||
    lower.includes('it is disabled')
  );
}

async function applySheetFormatting(
  accessToken: string,
  spreadsheetId: string,
  sheetIds: { summaryId?: number; studentsId?: number; questionsId?: number }
): Promise<void> {
  const ids = [sheetIds.summaryId, sheetIds.studentsId, sheetIds.questionsId].filter(
    (id): id is number => typeof id === 'number'
  );
  if (ids.length === 0) return;

  const requests = ids.flatMap((sheetId) => [
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.043, green: 0.341, blue: 0.816 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
              fontSize: 10,
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    },
    {
      autoResizeDimensions: {
        dimensions: {
          sheetId,
          dimension: 'COLUMNS',
          startIndex: 0,
          endIndex: 14,
        },
      },
    },
  ]);

  try {
    const res = await authedDriveFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
      },
      accessToken
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn('[SheetsReport] Formatting batchUpdate skipped:', res.status, errText);
    }
  } catch (err) {
    console.warn('[SheetsReport] Formatting batchUpdate failed (non-fatal):', err);
  }
}

async function uploadCsvAsGoogleSheetFallback(
  accessToken: string,
  reportsFolderId: string,
  title: string,
  csvContent: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const boundary = `elevate_sheet_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metadata = {
    name: title,
    mimeType: 'application/vnd.google-apps.spreadsheet',
    parents: [reportsFolderId],
    appProperties: {
      app: 'elevate_studio',
      role: 'test_cohort_report',
    },
  };

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/csv; charset=UTF-8',
    '',
    csvContent,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await authedDriveFetch(
    DRIVE_MULTIPART_UPLOAD_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
    accessToken
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(formatGoogleDriveError(errText || `HTTP ${res.status}`, 'Google Sheets CSV upload failed.'));
  }

  const created = await res.json();
  const spreadsheetId = created.id as string;
  const spreadsheetUrl =
    (created.webViewLink as string | undefined) ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  return { spreadsheetId, spreadsheetUrl };
}

async function updateCsvAsGoogleSheetFallback(
  accessToken: string,
  spreadsheetId: string,
  title: string,
  csvContent: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string } | null> {
  const boundary = `elevate_sheet_patch_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metadata = { name: title };
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/csv; charset=UTF-8',
    '',
    csvContent,
    `--${boundary}--`,
  ].join('\r\n');

  const res = await authedDriveFetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      spreadsheetId
    )}?uploadType=multipart&fields=id,name,webViewLink`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
    accessToken
  );

  if (res.status === 404 || res.status === 410) {
    return null;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      formatGoogleDriveError(errText || `HTTP ${res.status}`, 'Google Sheets CSV update failed.')
    );
  }

  const updated = await res.json();
  return {
    spreadsheetId: (updated.id as string) || spreadsheetId,
    spreadsheetUrl:
      (updated.webViewLink as string | undefined) ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

async function checkDriveFileActive(
  accessToken: string,
  fileId: string
): Promise<{ status: 'ok' | 'missing' | 'unknown'; webViewLink?: string }> {
  const res = await authedDriveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,trashed,webViewLink`,
    { method: 'GET' },
    accessToken
  );
  if (res.status === 404 || res.status === 410) {
    return { status: 'missing' };
  }
  if (!res.ok) {
    return { status: 'unknown' };
  }
  const meta = await res.json().catch(() => null);
  if (!meta || meta.trashed === true) {
    return { status: 'missing' };
  }
  return { status: 'ok', webViewLink: meta.webViewLink as string | undefined };
}

async function writeAndFormatSheetTabs(
  accessToken: string,
  spreadsheetId: string,
  sheetData: TestReportSheetData,
  sheetIdByTitle: Map<string, number>,
  clearBeforeWrite: boolean
): Promise<void> {
  if (clearBeforeWrite) {
    const clearRes = await authedDriveFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}/values:batchClear`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ranges: [
            `'${SHEET_NAMES.SUMMARY}'!A:Z`,
            `'${SHEET_NAMES.STUDENTS}'!A:Z`,
            `'${SHEET_NAMES.QUESTIONS}'!A:Z`,
          ],
        }),
      },
      accessToken
    );
    if (!clearRes.ok) {
      const errText = await clearRes.text().catch(() => '');
      throw new Error(
        formatGoogleDriveError(errText || `HTTP ${clearRes.status}`, 'Failed to clear old Google Sheet rows.')
      );
    }
  }

  const valuesRes = await authedDriveFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: `'${SHEET_NAMES.SUMMARY}'!A1`, values: sheetData.summaryRows },
          { range: `'${SHEET_NAMES.STUDENTS}'!A1`, values: sheetData.studentRows },
          { range: `'${SHEET_NAMES.QUESTIONS}'!A1`, values: sheetData.questionErrorRows },
        ],
      }),
    },
    accessToken
  );

  if (!valuesRes.ok) {
    const errText = await valuesRes.text().catch(() => '');
    throw new Error(formatGoogleDriveError(errText || `HTTP ${valuesRes.status}`, 'Failed to write Google Sheet rows.'));
  }

  const latestToken = (await ensureValidGoogleDriveToken()) || accessToken;
  await applySheetFormatting(latestToken, spreadsheetId, {
    summaryId: sheetIdByTitle.get(SHEET_NAMES.SUMMARY),
    studentsId: sheetIdByTitle.get(SHEET_NAMES.STUDENTS),
    questionsId: sheetIdByTitle.get(SHEET_NAMES.QUESTIONS),
  });
}

async function tryUpdateLinkedSpreadsheet(options: {
  accessToken: string;
  linkedRecord: LinkedTestSheetRecord;
  sheetData: TestReportSheetData;
  csvContentBuilder: () => string;
}): Promise<{
  spreadsheetId: string;
  spreadsheetUrl: string;
  usedCsvFallback: boolean;
} | null> {
  const { accessToken, linkedRecord, sheetData, csvContentBuilder } = options;
  const spreadsheetId = linkedRecord.spreadsheetId;

  const driveCheck = await checkDriveFileActive(accessToken, spreadsheetId);
  if (driveCheck.status === 'missing') {
    return null;
  }

  const getRes = await authedDriveFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=spreadsheetId,spreadsheetUrl,properties(title),sheets(properties(sheetId,title))`,
    { method: 'GET' },
    accessToken
  );

  if (!getRes.ok) {
    const errText = await getRes.text().catch(() => '');
    if (getRes.status === 404 || getRes.status === 410) {
      return null;
    }
    if (isSheetsApiDisabledError(getRes.status, errText)) {
      const updatedFallback = await updateCsvAsGoogleSheetFallback(
        accessToken,
        spreadsheetId,
        sheetData.title,
        csvContentBuilder()
      );
      if (!updatedFallback) return null;
      return {
        spreadsheetId: updatedFallback.spreadsheetId,
        spreadsheetUrl: updatedFallback.spreadsheetUrl,
        usedCsvFallback: true,
      };
    }
    throw new Error(
      formatGoogleDriveError(errText || `HTTP ${getRes.status}`, 'Failed to inspect linked Google Sheet.')
    );
  }

  const existingMeta = await getRes.json();
  const spreadsheetUrl =
    (existingMeta.spreadsheetUrl as string | undefined) ||
    driveCheck.webViewLink ||
    linkedRecord.spreadsheetUrl ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  const existingSheets: Array<{ properties?: { sheetId?: number; title?: string } }> =
    existingMeta.sheets || [];
  const sheetIdByTitle = new Map<string, number>();
  for (const s of existingSheets) {
    if (s.properties?.title && typeof s.properties.sheetId === 'number') {
      sheetIdByTitle.set(s.properties.title, s.properties.sheetId);
    }
  }

  const structureRequests: any[] = [];
  for (let idx = 0; idx < REQUIRED_SHEET_TABS.length; idx++) {
    const tabTitle = REQUIRED_SHEET_TABS[idx];
    if (!sheetIdByTitle.has(tabTitle)) {
      structureRequests.push({
        addSheet: {
          properties: {
            title: tabTitle,
            index: idx,
            gridProperties: { frozenRowCount: 1 },
          },
        },
      });
    }
  }

  if (existingMeta.properties?.title !== sheetData.title) {
    structureRequests.push({
      updateSpreadsheetProperties: {
        properties: { title: sheetData.title },
        fields: 'title',
      },
    });
  }

  if (structureRequests.length > 0) {
    const patchMetaRes = await authedDriveFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: structureRequests }),
      },
      accessToken
    );
    if (!patchMetaRes.ok) {
      const errText = await patchMetaRes.text().catch(() => '');
      throw new Error(
        formatGoogleDriveError(errText || `HTTP ${patchMetaRes.status}`, 'Failed to prepare linked Sheet tabs.')
      );
    }
    const patchJson = await patchMetaRes.json().catch(() => ({}));
    for (const reply of patchJson.replies || []) {
      const props = reply?.addSheet?.properties;
      if (props?.title && typeof props.sheetId === 'number') {
        sheetIdByTitle.set(props.title, props.sheetId);
      }
    }
  }

  await writeAndFormatSheetTabs(accessToken, spreadsheetId, sheetData, sheetIdByTitle, true);
  return { spreadsheetId, spreadsheetUrl, usedCsvFallback: false };
}

/**
 * Exports Per-Test Cohort Analytics to a formatted 3-tab Google Sheet inside
 * "Elevate Studio > Test Reports" using only existing `drive.file` permissions.
 * When `MASTER_SHEETS_LINKED_SYNC` is enabled, updates the linked sheet in place instead
 * of creating duplicates, while recovering transparently if the sheet was deleted in Drive.
 */
export async function exportCohortReportToGoogleSheets(
  analytics: PerTestCohortAnalytics,
  options?: ExportTestReportOptions
): Promise<GoogleSheetsReportExportResult> {
  const rows = options?.rows ?? analytics.studentRows;
  if (!analytics || rows.length === 0) {
    throw new Error('No attempt records available to export to Google Sheets.');
  }

  let accessToken = options?.accessToken || (await ensureValidGoogleDriveToken());
  if (!accessToken) {
    accessToken = await connectGoogleDrive(options?.preferredEmail);
  }
  if (!accessToken) {
    throw new Error('Google Drive sign-in is required to create a Google Sheet.');
  }

  const sheetData = buildTestReportSheetData(analytics, {
    filterLabel: options?.filterLabel,
    rows,
  });
  const csvContentBuilder = () =>
    buildCsvReportContent(analytics, {
      filterLabel: options?.filterLabel,
      rows,
    });

  const scopeKey = buildLinkedSheetScopeKey(analytics.testId, options?.workspaceId);
  const useLinkedSync = isFeatureEnabled('MASTER_SHEETS_LINKED_SYNC') && !options?.forceNewSheet;
  let recreatedAfterMissing = false;

  if (useLinkedSync) {
    const linkedMap = await syncLinkedTestSheetsFromDrive(accessToken).catch(() =>
      readLocalLinkedSheetsMap()
    );
    const existingRecord = linkedMap[scopeKey];
    if (existingRecord?.spreadsheetId) {
      const updated = await tryUpdateLinkedSpreadsheet({
        accessToken,
        linkedRecord: existingRecord,
        sheetData,
        csvContentBuilder,
      });

      if (updated) {
        const latestToken = (await ensureValidGoogleDriveToken()) || accessToken;
        await persistLinkedTestSheetRecord(
          scopeKey,
          {
            spreadsheetId: updated.spreadsheetId,
            spreadsheetUrl: updated.spreadsheetUrl,
            title: sheetData.title,
            lastSyncedAt: new Date().toISOString(),
            usedCsvFallback: updated.usedCsvFallback,
          },
          latestToken
        );
        return {
          spreadsheetId: updated.spreadsheetId,
          spreadsheetUrl: updated.spreadsheetUrl,
          title: sheetData.title,
          exportedStudentsCount: rows.length,
          usedCsvFallback: updated.usedCsvFallback,
          updatedExisting: true,
          recreatedAfterMissing: false,
        };
      }

      recreatedAfterMissing = true;
    }
  }

  const reportsFolderId = await getOrCreateTestReportsFolder(accessToken);
  const createPayload = {
    properties: {
      title: sheetData.title,
    },
    sheets: [
      {
        properties: {
          title: SHEET_NAMES.SUMMARY,
          index: 0,
          gridProperties: { frozenRowCount: 1 },
        },
      },
      {
        properties: {
          title: SHEET_NAMES.STUDENTS,
          index: 1,
          gridProperties: { frozenRowCount: 1 },
        },
      },
      {
        properties: {
          title: SHEET_NAMES.QUESTIONS,
          index: 2,
          gridProperties: { frozenRowCount: 1 },
        },
      },
    ],
  };

  const createRes = await authedDriveFetch(
    SHEETS_API_BASE,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createPayload),
    },
    accessToken
  );

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    if (isSheetsApiDisabledError(createRes.status, errText)) {
      const fallback = await uploadCsvAsGoogleSheetFallback(
        accessToken,
        reportsFolderId,
        sheetData.title,
        csvContentBuilder()
      );
      if (isFeatureEnabled('MASTER_SHEETS_LINKED_SYNC')) {
        const latestToken = (await ensureValidGoogleDriveToken()) || accessToken;
        await persistLinkedTestSheetRecord(
          scopeKey,
          {
            spreadsheetId: fallback.spreadsheetId,
            spreadsheetUrl: fallback.spreadsheetUrl,
            title: sheetData.title,
            lastSyncedAt: new Date().toISOString(),
            usedCsvFallback: true,
          },
          latestToken
        );
      }
      return {
        spreadsheetId: fallback.spreadsheetId,
        spreadsheetUrl: fallback.spreadsheetUrl,
        title: sheetData.title,
        exportedStudentsCount: rows.length,
        usedCsvFallback: true,
        updatedExisting: false,
        recreatedAfterMissing,
      };
    }
    throw new Error(formatGoogleDriveError(errText || `HTTP ${createRes.status}`, 'Failed to create Google Sheet.'));
  }

  const createdSheet = await createRes.json();
  const spreadsheetId = createdSheet.spreadsheetId as string;
  const spreadsheetUrl =
    (createdSheet.spreadsheetUrl as string | undefined) ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  const createdSheetsList: Array<{ properties?: { sheetId?: number; title?: string } }> =
    createdSheet.sheets || [];
  const sheetIdByTitle = new Map<string, number>();
  for (const s of createdSheetsList) {
    if (s.properties?.title && typeof s.properties.sheetId === 'number') {
      sheetIdByTitle.set(s.properties.title, s.properties.sheetId);
    }
  }

  await writeAndFormatSheetTabs(accessToken, spreadsheetId, sheetData, sheetIdByTitle, false);
  const latestToken = (await ensureValidGoogleDriveToken()) || accessToken;
  await moveDriveFileToFolder(latestToken, spreadsheetId, reportsFolderId);

  if (isFeatureEnabled('MASTER_SHEETS_LINKED_SYNC')) {
    await persistLinkedTestSheetRecord(
      scopeKey,
      {
        spreadsheetId,
        spreadsheetUrl,
        title: sheetData.title,
        lastSyncedAt: new Date().toISOString(),
        usedCsvFallback: false,
      },
      latestToken
    );
  }

  return {
    spreadsheetId,
    spreadsheetUrl,
    title: sheetData.title,
    exportedStudentsCount: rows.length,
    usedCsvFallback: false,
    updatedExisting: false,
    recreatedAfterMissing,
  };
}
