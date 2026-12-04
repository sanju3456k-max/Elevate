/**
 * Elevate Studio — Google Sheets Editor Add-on (v1)
 * =================================================
 * Provides `Extensions -> Elevate Studio` across EVERY Google Sheet (including
 * sheets exported via Master Console's Google Sheets / Sync Sheet action).
 *
 * Test Deployment (Immediate, Zero Marketplace Review):
 * 1. Go to https://script.google.com -> New Project ("Elevate Studio Add-on").
 * 2. Project Settings -> Check "Show appsscript.json manifest file in editor".
 * 3. Paste `appsscript.json`, `Code.gs`, and `ElevateSidebar.html`.
 * 4. Deploy -> Test deployments -> Select type: Editor Add-on -> Google Sheets ->
 *    Save & Test on any exported Sheet.
 */

var ELEVATE_DEFAULT_WORKER_URL = 'https://elevate-live-chat.elevate-live-chat.workers.dev';
var ELEVATE_DEFAULT_WORKSPACE_ID = 'primary';
var ELEVATE_MAX_SKEW_MS = 90000;

var PROP_KEYS = {
  WORKER_URL: 'ELEVATE_ADDON_WORKER_URL',
  HMAC_SECRET: 'ELEVATE_ADDON_HMAC_SECRET',
  ENC_KEY: 'ELEVATE_ADDON_ENC_KEY',
  WORKSPACE_ID: 'ELEVATE_ADDON_WORKSPACE_ID',
  LAST_BATCH_ID: 'ELEVATE_ADDON_LAST_BATCH_ID',
  LAST_CANONICAL_ID: 'ELEVATE_ADDON_LAST_CANONICAL_ID',
  LAST_TEST_TITLE: 'ELEVATE_ADDON_LAST_TEST_TITLE',
};

function onInstall(e) {
  onOpen(e);
}

/**
 * Adds `Extensions -> Elevate Studio` cleanly on every Sheet while respecting AuthMode.NONE.
 */
function onOpen(e) {
  var ui = SpreadsheetApp.getUi();
  var menu = ui.createAddonMenu();
  menu.addItem('Open Elevate Studio Sidebar', 'showElevateSidebar');

  if (!e || e.authMode !== ScriptApp.AuthMode.NONE) {
    var props = PropertiesService.getUserProperties();
    var lastTestTitle = props.getProperty(PROP_KEYS.LAST_TEST_TITLE);
    menu.addSeparator();
    if (lastTestTitle) {
      menu.addItem('Quick Sync: ' + String(lastTestTitle).slice(0, 28), 'addonQuickSyncLastTest');
    }
    menu.addItem('Pull Enrolled Roster', 'addonPullEnrollments');
    menu.addItem('Pull Published Catalog', 'addonPullPublishedCatalog');
    menu.addItem('Pull Remedial Directives', 'addonPullRemedialDirectives');
    menu.addSeparator();
    menu.addItem('Format Active Sheet', 'addonFormatActiveSheet');
    menu.addItem('Build Batch Attempt Matrix', 'addonBuildBatchAttemptMatrix');
  }

  menu.addSeparator();
  menu.addItem('Connection Settings', 'showElevateSidebar');
  menu.addToUi();
}

function showElevateSidebar() {
  var html = HtmlService.createHtmlOutputFromFile('ElevateSidebar')
    .setTitle('Elevate Studio')
    .setWidth(320);
  SpreadsheetApp.getUi().showSidebar(html);
}

function addonGetSettings() {
  var userProps = PropertiesService.getUserProperties();
  var scriptProps = PropertiesService.getScriptProperties();
  var workerUrl = String(
    userProps.getProperty(PROP_KEYS.WORKER_URL) ||
      scriptProps.getProperty('ELEVATE_WORKER_URL') ||
      ELEVATE_DEFAULT_WORKER_URL
  )
    .trim()
    .replace(/\/+$/, '');
  var hmacSecret = String(
    userProps.getProperty(PROP_KEYS.HMAC_SECRET) ||
      scriptProps.getProperty('ELEVATE_HMAC_SECRET') ||
      ''
  ).trim();
  var workspaceId = String(
    userProps.getProperty(PROP_KEYS.WORKSPACE_ID) || ELEVATE_DEFAULT_WORKSPACE_ID
  ).trim() || ELEVATE_DEFAULT_WORKSPACE_ID;

  var userEmail = '';
  try {
    userEmail = Session.getActiveUser().getEmail() || '';
  } catch (err) {}

  return {
    workerUrl: workerUrl,
    hasSecret: Boolean(hmacSecret),
    maskedSecret: hmacSecret ? '••••••••' + hmacSecret.slice(-6) : '',
    workspaceId: workspaceId,
    userEmail: userEmail,
    lastBatchId: userProps.getProperty(PROP_KEYS.LAST_BATCH_ID) || '',
    lastCanonicalId: userProps.getProperty(PROP_KEYS.LAST_CANONICAL_ID) || '',
    lastTestTitle: userProps.getProperty(PROP_KEYS.LAST_TEST_TITLE) || '',
  };
}

function addonSaveSettings(input) {
  var userProps = PropertiesService.getUserProperties();
  var workerUrl = String((input && input.workerUrl) || ELEVATE_DEFAULT_WORKER_URL)
    .trim()
    .replace(/\/+$/, '');
  var workspaceId = String((input && input.workspaceId) || ELEVATE_DEFAULT_WORKSPACE_ID).trim() || ELEVATE_DEFAULT_WORKSPACE_ID;
  var newSecret = String((input && input.hmacSecret) || '').trim();
  var encKey = String((input && input.encKey) || '').trim();

  if (!workerUrl || workerUrl.indexOf('https://') !== 0) {
    throw new Error('Worker URL must start with https://');
  }

  userProps.setProperty(PROP_KEYS.WORKER_URL, workerUrl);
  userProps.setProperty(PROP_KEYS.WORKSPACE_ID, workspaceId);
  if (newSecret) {
    userProps.setProperty(PROP_KEYS.HMAC_SECRET, newSecret);
  }
  if (encKey) {
    userProps.setProperty(PROP_KEYS.ENC_KEY, encKey);
  }

  if (!userProps.getProperty(PROP_KEYS.HMAC_SECRET)) {
    throw new Error('HMAC Secret is required on first setup.');
  }
  return addonGetSettings();
}

function addonGetInternalConfig_() {
  var userProps = PropertiesService.getUserProperties();
  var scriptProps = PropertiesService.getScriptProperties();
  var hmacSecret = String(
    userProps.getProperty(PROP_KEYS.HMAC_SECRET) ||
      scriptProps.getProperty('ELEVATE_HMAC_SECRET') ||
      ''
  ).trim();
  var workerUrl = String(
    userProps.getProperty(PROP_KEYS.WORKER_URL) ||
      scriptProps.getProperty('ELEVATE_WORKER_URL') ||
      ELEVATE_DEFAULT_WORKER_URL
  )
    .trim()
    .replace(/\/+$/, '');
  var encSecret = String(
    userProps.getProperty(PROP_KEYS.ENC_KEY) || scriptProps.getProperty('ELEVATE_ENC_KEY') || ''
  ).trim();
  var workspaceId = String(
    userProps.getProperty(PROP_KEYS.WORKSPACE_ID) || ELEVATE_DEFAULT_WORKSPACE_ID
  ).trim() || ELEVATE_DEFAULT_WORKSPACE_ID;

  if (!hmacSecret) {
    throw new Error('Please save your Elevate HMAC Secret in the Sidebar first.');
  }
  if (!workerUrl) {
    throw new Error('Please configure your Cloudflare Worker URL in the Sidebar.');
  }

  return {
    hmacSecret: hmacSecret,
    encSecret: encSecret,
    workerUrl: workerUrl,
    workspaceId: workspaceId,
  };
}

function elevateBytesToHex_(bytes) {
  var out = [];
  for (var i = 0; i < bytes.length; i++) {
    var unsigned = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    var hex = unsigned.toString(16);
    out.push(hex.length === 1 ? '0' + hex : hex);
  }
  return out.join('');
}

function elevateTimingSafeEqualHex_(a, b) {
  var normA = String(a || '').trim().toLowerCase();
  var normB = String(b || '').trim().toLowerCase();
  if (!normA || normA.length !== normB.length) return false;
  var diff = 0;
  for (var i = 0; i < normA.length; i++) {
    diff |= normA.charCodeAt(i) ^ normB.charCodeAt(i);
  }
  return diff === 0;
}

function elevateDeriveEncKey_(hmacSecret, explicitEncSecret) {
  if (explicitEncSecret) return explicitEncSecret;
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    'elevate-aes-key-v1:' + hmacSecret,
    Utilities.Charset.UTF_8
  );
  return elevateBytesToHex_(digest);
}

function elevateXorKeystream_(encKeyStr, nonce, inputBytes) {
  var out = [];
  var blockCount = Math.ceil(inputBytes.length / 32);
  var offset = 0;
  for (var blockIdx = 0; blockIdx < blockCount; blockIdx++) {
    var stream = Utilities.computeHmacSha256Signature(
      blockIdx + ':' + nonce,
      encKeyStr,
      Utilities.Charset.UTF_8
    );
    var take = Math.min(32, inputBytes.length - offset);
    for (var j = 0; j < take; j++) {
      var xored = (inputBytes[offset + j] & 0xff) ^ (stream[j] & 0xff);
      out.push(xored > 127 ? xored - 256 : xored);
    }
    offset += take;
  }
  return out;
}

function elevateGenerateNonce_() {
  var raw = Utilities.getUuid().replace(/-/g, '') + String(new Date().getTime()).slice(-6);
  return raw.slice(0, 24);
}

function elevateEncryptAndSign_(payloadObj, config) {
  var timestamp = new Date().getTime();
  var nonce = elevateGenerateNonce_();
  var encKey = elevateDeriveEncKey_(config.hmacSecret, config.encSecret);
  var plainBytes = Utilities.newBlob(JSON.stringify(payloadObj), 'text/plain', 'UTF-8').getBytes();
  var cipherBytes = elevateXorKeystream_(encKey, nonce, plainBytes);
  var ciphertextB64 = Utilities.base64Encode(cipherBytes);
  var canonical = 'v1.' + timestamp + '.' + nonce + '.' + ciphertextB64;
  var sigBytes = Utilities.computeHmacSha256Signature(canonical, config.hmacSecret, Utilities.Charset.UTF_8);
  return {
    version: 1,
    timestamp: timestamp,
    nonce: nonce,
    ciphertextB64: ciphertextB64,
    signature: elevateBytesToHex_(sigBytes),
  };
}

function elevateVerifyAndDecrypt_(envelope, config) {
  if (!envelope || envelope.version !== 1) {
    throw new Error('Unsupported or missing bridge envelope.');
  }
  if (typeof envelope.timestamp !== 'number' || typeof envelope.nonce !== 'string') {
    throw new Error('Malformed timestamp or nonce.');
  }
  var nowMs = new Date().getTime();
  if (Math.abs(nowMs - envelope.timestamp) > ELEVATE_MAX_SKEW_MS) {
    throw new Error('Response timestamp expired.');
  }
  var canonical = 'v1.' + envelope.timestamp + '.' + envelope.nonce + '.' + envelope.ciphertextB64;
  var expectedSig = elevateBytesToHex_(
    Utilities.computeHmacSha256Signature(canonical, config.hmacSecret, Utilities.Charset.UTF_8)
  );
  if (!elevateTimingSafeEqualHex_(expectedSig, envelope.signature)) {
    throw new Error('Invalid HMAC signature in Worker response.');
  }
  var encKey = elevateDeriveEncKey_(config.hmacSecret, config.encSecret);
  var cipherBytes = Utilities.base64Decode(envelope.ciphertextB64);
  var plainBytes = elevateXorKeystream_(encKey, envelope.nonce, cipherBytes);
  var plainJson = Utilities.newBlob(plainBytes).getDataAsString('UTF-8');
  return JSON.parse(plainJson);
}

function addonCallWorker_(action, params) {
  var config = addonGetInternalConfig_();
  var safeParams = params || {};
  if (!safeParams.workspaceId) {
    safeParams.workspaceId = config.workspaceId;
  }
  var reqEnvelope = elevateEncryptAndSign_({ action: action, params: safeParams }, config);
  var res = UrlFetchApp.fetch(config.workerUrl + '/api/apps-script/bridge', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(reqEnvelope),
    muteHttpExceptions: true,
  });
  var status = res.getResponseCode();
  var rawText = res.getContentText() || '';
  var json = null;
  try {
    json = rawText ? JSON.parse(rawText) : {};
  } catch (parseErr) {
    if (status === 429 || rawText.indexOf('1027') !== -1) {
      throw new Error(
        'Cloudflare Worker daily limit (Error 1027 / HTTP 429) reached. Resets daily at 00:00 UTC (5:30 AM IST).'
      );
    }
    throw new Error('Worker returned non-JSON (HTTP ' + status + '): ' + rawText.slice(0, 100));
  }
  if (status < 200 || status >= 300) {
    throw new Error((json && json.error) || 'Worker returned HTTP ' + status);
  }
  var decrypted = elevateVerifyAndDecrypt_(json, config);
  if (!decrypted.ok) {
    throw new Error(decrypted.error || 'Bridge call failed.');
  }
  return decrypted.result;
}

function addonPingBridge() {
  var result = addonCallWorker_('ping', {});
  return {
    ok: true,
    serverTime: result.serverTime || new Date().toISOString(),
    bridgeVersion: result.bridgeVersion || 'v1',
  };
}

function addonNormalizeTestsList_(testsField) {
  if (Array.isArray(testsField)) return testsField;
  if (testsField && typeof testsField === 'object') {
    var keys = Object.keys(testsField);
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      var item = testsField[keys[i]];
      if (item && typeof item === 'object') {
        if (!item.id) item.id = keys[i];
        out.push(item);
      }
    }
    return out;
  }
  return [];
}

function addonLoadBatchCatalogs() {
  var batchData = addonCallWorker_('pull_batch_catalogs', {});
  var publishedData = addonCallWorker_('pull_published_catalog', {});
  var batches = Array.isArray(batchData.batches) ? batchData.batches : [];
  var pubTests = addonNormalizeTestsList_(publishedData.tests);

  var batchById = {};
  for (var b = 0; b < batches.length; b++) {
    batches[b].tests = Array.isArray(batches[b].tests) ? batches[b].tests : [];
    batchById[batches[b].batchId] = batches[b];
  }

  var projectedPubTests = pubTests.map(function (t) {
    var rev = Math.max(1, Number(t.paperRevision || 1) || 1);
    var tid = String(t.id || '');
    var canonicalId = rev > 1 ? tid + '__r' + rev : tid;
    var item = {
      id: tid,
      canonicalId: canonicalId,
      batchId: String(t.batchId || '').trim(),
      title: String(t.title || 'Untitled Test'),
      topic: String(t.topic || t.category || ''),
      questionsCount: Array.isArray(t.questions) ? t.questions.length : Number(t.questionCount || 0) || 0,
    };
    if (item.batchId && batchById[item.batchId]) {
      var targetList = batchById[item.batchId].tests;
      var exists = false;
      for (var k = 0; k < targetList.length; k++) {
        if (targetList[k].canonicalId === item.canonicalId) {
          exists = true;
          break;
        }
      }
      if (!exists) targetList.push(item);
    }
    return item;
  });

  batches.sort(function (a, c) {
    return (c.tests ? c.tests.length : 0) - (a.tests ? a.tests.length : 0);
  });

  return {
    batches: batches,
    publishedTests: projectedPubTests,
  };
}

function addonWriteTab_(ss, tabName, rows) {
  var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
  sheet.clearContents();
  if (Array.isArray(rows) && rows.length > 0 && rows[0].length > 0) {
    sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sheet.setFrozenRows(1);
    addonApplySheetStyling_(sheet, rows.length, rows[0].length);
  }
  return sheet;
}

function addonApplySheetStyling_(sheet, rowCount, colCount) {
  if (rowCount < 1 || colCount < 1) return;
  var headerRange = sheet.getRange(1, 1, 1, colCount);
  headerRange
    .setBackground('#0B57D0')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold');

  var safeCols = Math.min(colCount, 20);
  try {
    sheet.autoResizeColumns(1, safeCols);
  } catch (err) {}

  // Add green (>= 90) and red (< 40) highlighting if an Accuracy / Percentage column exists
  if (rowCount >= 2) {
    var headers = headerRange.getValues()[0];
    var pctColIdx = -1;
    for (var c = 0; c < headers.length; c++) {
      var h = String(headers[c] || '').toLowerCase();
      if (h.indexOf('accuracy') !== -1 || h.indexOf('percentage') !== -1) {
        pctColIdx = c + 1;
        break;
      }
    }
    if (pctColIdx > 0) {
      var dataRange = sheet.getRange(2, pctColIdx, rowCount - 1, 1);
      var highRule = SpreadsheetApp.newConditionalFormatRule()
        .whenNumberGreaterThanOrEqualTo(90)
        .setBackground('#E6F4EA')
        .setFontColor('#137333')
        .setRanges([dataRange])
        .build();
      var lowRule = SpreadsheetApp.newConditionalFormatRule()
        .whenNumberLessThan(40)
        .setBackground('#FCE8E6')
        .setFontColor('#B3261E')
        .setRanges([dataRange])
        .build();
      sheet.setConditionalFormatRules([highRule, lowRule]);
    }
  }
}

function addonFormatActiveSheet() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) {
    return { ok: false, message: 'Active sheet is empty.' };
  }
  sheet.setFrozenRows(1);
  addonApplySheetStyling_(sheet, lastRow, lastCol);
  return { ok: true, sheetName: sheet.getName(), rows: lastRow };
}

function addonFormatMmSs_(seconds) {
  var safe = Math.max(0, Math.round(Number(seconds || 0)));
  var m = Math.floor(safe / 60);
  var s = safe % 60;
  return m + 'm ' + (s < 10 ? '0' + s : s) + 's';
}

function addonPullTestReport(options) {
  var canonicalId = String((options && options.canonicalId) || '').trim();
  if (!canonicalId) {
    throw new Error('Please choose a test or enter its Canonical ID.');
  }
  var batchId = String((options && options.batchId) || '').trim();
  var testTitle = String((options && options.testTitle) || canonicalId).trim();
  var targetMode = String((options && options.targetMode) || 'standard').trim(); // 'standard' | 'per_test_tab'

  var userProps = PropertiesService.getUserProperties();
  userProps.setProperty(PROP_KEYS.LAST_BATCH_ID, batchId);
  userProps.setProperty(PROP_KEYS.LAST_CANONICAL_ID, canonicalId);
  userProps.setProperty(PROP_KEYS.LAST_TEST_TITLE, testTitle);

  var data = addonCallWorker_('pull_leaderboard', {
    canonicalId: canonicalId,
    includeGuests: true,
    batchId: batchId || undefined,
  });

  var entries = Array.isArray(data.entries) ? data.entries : [];
  var summaryRows = [
    ['Metric', 'Value'],
    ['Test Title', data.testTitle || testTitle],
    ['Canonical ID', data.canonicalId || canonicalId],
    ['Batch Filter', batchId || 'All Batches'],
    ['Synced At', new Date().toLocaleString()],
    ['Leaderboard Cohort Rows', entries.length],
    ['Reported Participants', Number(data.totalParticipants || entries.length)],
  ];

  var studentRows = [[
    'Rank',
    'Student Name',
    'Email',
    'Attempt Mode',
    'Audience',
    'Score',
    'Total Points',
    'Accuracy (%)',
    'Time Spent',
    'Wrong Q Indices (0-based)',
    'Completed At',
  ]];

  for (var i = 0; i < entries.length; i++) {
    var r = entries[i];
    var wrong = Array.isArray(r.wrongQuestionIndices) && r.wrongQuestionIndices.length > 0
      ? r.wrongQuestionIndices.join('; ')
      : 'None';
    studentRows.push([
      i + 1,
      r.userName || 'Student',
      r.userEmail || 'N/A',
      String(r.attemptMode || 'online').toUpperCase(),
      r.isGuest ? 'Guest' : 'Enrolled / Registered',
      Number(r.score || 0),
      Number(r.totalPoints || 0),
      Number(Number(r.percentage || 0).toFixed(1)),
      addonFormatMmSs_(r.timeSpentSeconds || 0),
      wrong,
      r.completedAt ? new Date(r.completedAt).toLocaleString() : '',
    ]);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (targetMode === 'per_test_tab') {
    var safeTab = ('Perf - ' + (data.testTitle || testTitle)).replace(/[[\]*?/\\:]/g, ' ').slice(0, 95);
    addonWriteTab_(ss, safeTab, studentRows);
    return { ok: true, tabName: safeTab, count: entries.length };
  }

  addonWriteTab_(ss, 'Summary', summaryRows);
  addonWriteTab_(ss, 'Student Performance', studentRows);
  return { ok: true, tabName: 'Student Performance', count: entries.length };
}

function addonQuickSyncLastTest() {
  var props = PropertiesService.getUserProperties();
  var canonicalId = props.getProperty(PROP_KEYS.LAST_CANONICAL_ID);
  if (!canonicalId) {
    showElevateSidebar();
    return;
  }
  var res = addonPullTestReport({
    canonicalId: canonicalId,
    batchId: props.getProperty(PROP_KEYS.LAST_BATCH_ID) || '',
    testTitle: props.getProperty(PROP_KEYS.LAST_TEST_TITLE) || canonicalId,
  });
  SpreadsheetApp.getUi().alert('Synced ' + res.count + ' row(s) into "' + res.tabName + '".');
}

function addonPullEnrollments(batchId) {
  var result = addonCallWorker_('pull_enrollments', batchId ? { batchId: String(batchId).trim() } : {});
  var list = Array.isArray(result.enrollments) ? result.enrollments : [];
  var rows = [['ID', 'Batch ID', 'Batch Title', 'Student Name', 'Email', 'Phone', 'Status', 'Enrolled At', 'Expires At']];
  for (var i = 0; i < list.length; i++) {
    var e = list[i];
    rows.push([
      e.id || '',
      e.batchId || '',
      e.batchTitle || '',
      e.studentName || '',
      e.studentEmail || '',
      e.studentPhone || '',
      e.status || '',
      e.enrolledAt || '',
      e.expiresAt || '',
    ]);
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  addonWriteTab_(ss, 'Enrolled Roster', rows);
  return { ok: true, count: list.length, tabName: 'Enrolled Roster' };
}

function addonPullPublishedCatalog() {
  var result = addonCallWorker_('pull_published_catalog', {});
  var tests = addonNormalizeTestsList_(result.tests);
  var rows = [['Test ID', 'Title', 'Canonical ID', 'Topic', 'Questions', 'Time Limit (m)', 'Published At']];
  for (var i = 0; i < tests.length; i++) {
    var t = tests[i];
    var rev = Math.max(1, Number(t.paperRevision || 1) || 1);
    var canonicalId = rev > 1 ? String(t.id || '') + '__r' + rev : String(t.id || '');
    rows.push([
      t.id || '',
      t.title || '',
      canonicalId,
      t.topic || t.category || '',
      Array.isArray(t.questions) ? t.questions.length : Number(t.questionCount || 0) || 0,
      t.timeLimitMinutes || 0,
      t.updatedAt || t.createdAt || '',
    ]);
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  addonWriteTab_(ss, 'Published Catalog', rows);
  return { ok: true, count: tests.length, tabName: 'Published Catalog' };
}

function addonPullRemedialDirectives() {
  var result = addonCallWorker_('pull_remedial_directives', {});
  var list = Array.isArray(result.directives) ? result.directives : [];
  var rows = [['Directive ID', 'Batch ID', 'Title', 'Target Type', 'Question Count', 'Updated At']];
  for (var i = 0; i < list.length; i++) {
    var d = list[i];
    rows.push([
      d.id || '',
      d.batchId || '',
      d.title || d.customTitle || '',
      d.isSharedDirective ? 'Shared Cohort' : 'Individual',
      Array.isArray(d.questionIds) ? d.questionIds.length : 0,
      d.updatedAt || d.createdAt || '',
    ]);
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  addonWriteTab_(ss, 'Remedial Directives', rows);
  return { ok: true, count: list.length, tabName: 'Remedial Directives' };
}

/**
 * Aggregates student attempt counts & average accuracy across all performance tabs
 * in the current workbook ("Student Performance" and "Perf - *" tabs).
 */
function addonBuildBatchAttemptMatrix() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  var statsMap = {};

  for (var s = 0; s < sheets.length; s++) {
    var sheet = sheets[s];
    var name = sheet.getName();
    if (name !== 'Student Performance' && name.indexOf('Perf - ') !== 0) continue;
    var values = sheet.getDataRange().getValues();
    if (!values || values.length < 2) continue;

    var headers = values[0].map(function (h) { return String(h || '').toLowerCase(); });
    var nameIdx = headers.indexOf('student name');
    var emailIdx = headers.indexOf('email / contact');
    if (emailIdx === -1) emailIdx = headers.indexOf('email');
    var pctIdx = -1;
    for (var hi = 0; hi < headers.length; hi++) {
      if (headers[hi].indexOf('accuracy') !== -1 || headers[hi].indexOf('percentage') !== -1) {
        pctIdx = hi;
        break;
      }
    }
    if (nameIdx === -1) continue;

    for (var r = 1; r < values.length; r++) {
      var stName = String(values[r][nameIdx] || '').trim();
      var stEmail = emailIdx >= 0 ? String(values[r][emailIdx] || '').trim() : '';
      if (!stName) continue;
      var key = (stEmail && stEmail !== 'N/A' ? stEmail.toLowerCase() : stName.toLowerCase());
      if (!statsMap[key]) {
        statsMap[key] = {
          name: stName,
          email: stEmail || 'N/A',
          attempts: 0,
          pctSum: 0,
          bestPct: 0,
          tabs: [],
        };
      }
      var pct = pctIdx >= 0 ? Number(values[r][pctIdx] || 0) : 0;
      statsMap[key].attempts += 1;
      statsMap[key].pctSum += pct;
      if (pct > statsMap[key].bestPct) statsMap[key].bestPct = pct;
      if (statsMap[key].tabs.indexOf(name) === -1) statsMap[key].tabs.push(name);
    }
  }

  var keys = Object.keys(statsMap);
  var rows = [['Student Name', 'Email / Contact', 'Total Attempts Found', 'Average Accuracy (%)', 'Best Accuracy (%)', 'Source Tabs']];
  keys.sort(function (a, b) {
    return statsMap[b].attempts - statsMap[a].attempts || statsMap[b].pctSum - statsMap[a].pctSum;
  });

  for (var k = 0; k < keys.length; k++) {
    var st = statsMap[keys[k]];
    rows.push([
      st.name,
      st.email,
      st.attempts,
      Number((st.pctSum / Math.max(1, st.attempts)).toFixed(1)),
      Number(st.bestPct.toFixed(1)),
      st.tabs.join(', '),
    ]);
  }

  addonWriteTab_(ss, 'Batch Attempt Matrix', rows);
  return { ok: true, students: keys.length, tabName: 'Batch Attempt Matrix' };
}
