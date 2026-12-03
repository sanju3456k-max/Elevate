/**
 * Elevate Studio — Zero-Trust Encrypted Google Apps Script Bridge (v1)
 * =====================================================================
 * Setup (One-Time, Owner Only):
 * 1. Open target Google Sheet -> Extensions -> Apps Script -> paste this file.
 * 2. Project Settings -> Script Properties -> Add:
 *    - ELEVATE_HMAC_SECRET : Same 256-bit secret set in Cloudflare Worker (`wrangler secret put APPS_SCRIPT_HMAC_SECRET`)
 *    - ELEVATE_WORKER_URL  : e.g. https://elevate-live-chat.<your-subdomain>.workers.dev
 *    - ALLOWED_SHEET_IDS   : (Optional) Comma-separated Spreadsheet IDs allowed for automated writes
 *    - ALLOWED_FOLDER_ID   : (Optional) Drive Folder ID ("Elevate Studio > Test Reports")
 *    - ELEVATE_ENC_KEY     : (Optional) Only set if overriding APPS_SCRIPT_ENC_KEY on Cloudflare Worker
 * 3. Deploy -> New deployment -> Web app -> Execute as: "Me" -> Who has access: "Anyone".
 *    (Access is enforced cryptographically per-request via HMAC-SHA256 + 90s Timestamp + One-Time Nonce.)
 * 4. Set the Web App `/exec` URL in Cloudflare Worker: `npx wrangler secret put APPS_SCRIPT_WEBHOOK_URL`
 */

var ELEVATE_MAX_SKEW_MS = 90000;
var ELEVATE_NONCE_TTL_SEC = 120;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Elevate Studio')
    .addItem('Pull Test Performance Report', 'elevatePullTestPerformanceReport')
    .addSeparator()
    .addItem('Pull Latest Enrollments', 'elevatePullEnrollments')
    .addItem('Pull Published Catalog', 'elevatePullPublishedCatalog')
    .addItem('Pull Remedial Directives', 'elevatePullRemedialDirectives')
    .addSeparator()
    .addItem('Test Encrypted Bridge (Ping)', 'elevateTestBridgePing')
    .addToUi();
}

function elevateGetConfig_() {
  var props = PropertiesService.getScriptProperties();
  var secret = String(props.getProperty('ELEVATE_HMAC_SECRET') || '').trim();
  if (!secret) {
    throw new Error('ELEVATE_HMAC_SECRET is missing in Script Properties.');
  }
  return {
    hmacSecret: secret,
    encSecret: String(props.getProperty('ELEVATE_ENC_KEY') || '').trim(),
    workerUrl: String(props.getProperty('ELEVATE_WORKER_URL') || '').trim().replace(/\/+$/, ''),
    allowedSheetIds: String(props.getProperty('ALLOWED_SHEET_IDS') || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean),
    allowedFolderId: String(props.getProperty('ALLOWED_FOLDER_ID') || '').trim(),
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
    throw new Error('Request timestamp expired.');
  }
  var canonical = 'v1.' + envelope.timestamp + '.' + envelope.nonce + '.' + envelope.ciphertextB64;
  var expectedSig = elevateBytesToHex_(
    Utilities.computeHmacSha256Signature(canonical, config.hmacSecret, Utilities.Charset.UTF_8)
  );
  if (!elevateTimingSafeEqualHex_(expectedSig, envelope.signature)) {
    throw new Error('Invalid HMAC signature.');
  }

  var cache = CacheService.getScriptCache();
  var nonceKey = 'elevate_nonce_' + envelope.nonce;
  if (cache.get(nonceKey)) {
    throw new Error('Replay detected: nonce already used.');
  }
  cache.put(nonceKey, '1', ELEVATE_NONCE_TTL_SEC);

  var encKey = elevateDeriveEncKey_(config.hmacSecret, config.encSecret);
  var cipherBytes = Utilities.base64Decode(envelope.ciphertextB64);
  var plainBytes = elevateXorKeystream_(encKey, envelope.nonce, cipherBytes);
  var plainJson = Utilities.newBlob(plainBytes).getDataAsString('UTF-8');
  return JSON.parse(plainJson);
}

function elevateJsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function elevateLogAudit_(ss, direction, action, status, details) {
  try {
    var sheet = ss.getSheetByName('_AuditLog') || ss.insertSheet('_AuditLog');
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(['Timestamp', 'Direction', 'Action', 'Status', 'Details']);
    }
    sheet.appendRow([new Date().toISOString(), direction, action, status, String(details || '')]);
  } catch (err) {
    // Non-fatal audit logging
  }
}

function elevateAssertTargetSheetAllowed_(spreadsheetId, config) {
  if (config.allowedSheetIds.length > 0 && config.allowedSheetIds.indexOf(spreadsheetId) === -1) {
    throw new Error('Target spreadsheetId is not in ALLOWED_SHEET_IDS whitelist.');
  }
}

function elevateWriteTableTab_(ss, tabName, rows) {
  var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
  sheet.clearContents();
  if (Array.isArray(rows) && rows.length > 0) {
    var width = rows[0].length;
    if (width > 0) {
      sheet.getRange(1, 1, rows.length, width).setValues(rows);
      sheet.setFrozenRows(1);
    }
  }
}

/**
 * Inbound Webhook from Cloudflare Worker (Authenticated & Encrypted via HMAC-SHA256-CTR).
 */
function doPost(e) {
  var config;
  try {
    config = elevateGetConfig_();
    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '';
    var envelope = JSON.parse(rawBody);
    var req = elevateVerifyAndDecrypt_(envelope, config);
    var action = String(req.action || 'sync_test_report');
    var payloadData = req.data || {};
    var ss = null;

    if (payloadData.spreadsheetId) {
      elevateAssertTargetSheetAllowed_(String(payloadData.spreadsheetId), config);
      ss = SpreadsheetApp.openById(String(payloadData.spreadsheetId));
    } else {
      ss = SpreadsheetApp.getActiveSpreadsheet();
    }

    if (!ss) {
      return elevateJsonOutput_(
        elevateEncryptAndSign_({ ok: false, error: 'No target spreadsheet available.' }, config)
      );
    }
    elevateAssertTargetSheetAllowed_(ss.getId(), config);

    if (action === 'sync_test_report') {
      if (payloadData.summaryRows) elevateWriteTableTab_(ss, 'Summary', payloadData.summaryRows);
      if (payloadData.studentRows) elevateWriteTableTab_(ss, 'Student Performance', payloadData.studentRows);
      if (payloadData.questionErrorRows) {
        elevateWriteTableTab_(ss, 'Question Error Analysis', payloadData.questionErrorRows);
      }
      elevateLogAudit_(
        ss,
        'inbound_worker',
        action,
        'ok',
        'Test=' + (req.testId || '') + ' By=' + (req.pushedBy || '')
      );
    } else {
      elevateLogAudit_(ss, 'inbound_worker', action, 'ok', 'Received custom bridge event');
    }

    return elevateJsonOutput_(
      elevateEncryptAndSign_(
        {
          ok: true,
          action: action,
          spreadsheetId: ss.getId(),
          spreadsheetUrl: ss.getUrl(),
          syncedAt: new Date().toISOString(),
        },
        config
      )
    );
  } catch (err) {
    var msg = err && err.message ? err.message : String(err);
    if (config && config.hmacSecret) {
      return elevateJsonOutput_(elevateEncryptAndSign_({ ok: false, error: msg }, config));
    }
    return elevateJsonOutput_({ ok: false, error: msg });
  }
}

function elevateCallWorkerBridge_(action, params) {
  var config = elevateGetConfig_();
  if (!config.workerUrl) {
    throw new Error('ELEVATE_WORKER_URL is missing in Script Properties.');
  }
  var reqEnvelope = elevateEncryptAndSign_({ action: action, params: params || {} }, config);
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
        'Cloudflare Worker daily free quota (100k req/day) temporarily reached (Error 1027 / HTTP 429). Quota resets daily at 00:00 UTC (5:30 AM IST), or upgrade to Cloudflare Workers Paid ($5/mo).'
      );
    }
    throw new Error('Worker returned non-JSON response (HTTP ' + status + '): ' + rawText.slice(0, 120));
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

function elevateTestBridgePing() {
  var result = elevateCallWorkerBridge_('ping', {});
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  elevateLogAudit_(ss, 'outbound_sheet', 'ping', 'ok', JSON.stringify(result));
  SpreadsheetApp.getUi().alert(
    'Encrypted Bridge Connected!\nServer Time: ' + (result.serverTime || '')
  );
}

function elevatePullEnrollments() {
  var result = elevateCallWorkerBridge_('pull_enrollments', {});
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
  elevateWriteTableTab_(ss, 'Enrolled Roster', rows);
  elevateLogAudit_(ss, 'outbound_sheet', 'pull_enrollments', 'ok', 'Rows=' + list.length);
  SpreadsheetApp.getUi().alert('Synced ' + list.length + ' enrollment records into "Enrolled Roster".');
}

function elevateNormalizeTestsList_(testsField) {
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

function elevatePullPublishedCatalog() {
  var result = elevateCallWorkerBridge_('pull_published_catalog', {});
  var tests = elevateNormalizeTestsList_(result.tests);
  var rows = [['Test ID', 'Title', 'Canonical Leaderboard ID', 'Topic', 'Questions', 'Time Limit (m)', 'Published At']];
  for (var i = 0; i < tests.length; i++) {
    var t = tests[i];
    var rev = Number(t.paperRevision || 1);
    var canonicalId = rev > 1 ? String(t.id || '') + '__r' + rev : String(t.id || '');
    rows.push([
      t.id || '',
      t.title || '',
      canonicalId,
      t.topic || t.category || '',
      Array.isArray(t.questions) ? t.questions.length : (t.questionCount || 0),
      t.timeLimitMinutes || 0,
      t.updatedAt || t.createdAt || '',
    ]);
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  elevateWriteTableTab_(ss, 'Published Catalog', rows);
  elevateLogAudit_(ss, 'outbound_sheet', 'pull_published_catalog', 'ok', 'Tests=' + tests.length);
  SpreadsheetApp.getUi().alert('Synced ' + tests.length + ' published tests into "Published Catalog".');
}

function elevateFormatMmSs_(seconds) {
  var safe = Math.max(0, Math.round(Number(seconds || 0)));
  var m = Math.floor(safe / 60);
  var s = safe % 60;
  return m + 'm ' + (s < 10 ? '0' + s : s) + 's';
}

/**
 * Pulls encrypted Student Performance Mapping records directly via Apps Script -> Worker (`pull_leaderboard`).
 * Enter a Test Title (e.g. "Properties of Complex Numbers") or exact Canonical ID.
 */
function elevatePullTestPerformanceReport() {
  var ui = SpreadsheetApp.getUi();
  var prompt = ui.prompt(
    'Pull Test Performance Report',
    'Enter Test Title (e.g. Properties of Complex Numbers) or Test/Canonical ID:',
    ui.ButtonSet.OK_CANCEL
  );
  if (prompt.getSelectedButton() !== ui.Button.OK) return;
  var query = String(prompt.getResponseText() || '').trim();
  if (!query) {
    ui.alert('Please enter a valid Test Title or ID.');
    return;
  }

  var batchPrompt = ui.prompt(
    'Optional Batch Filter',
    'Enter Batch ID to filter (e.g. batch_testing_01) or leave blank for all batches:',
    ui.ButtonSet.OK_CANCEL
  );
  if (batchPrompt.getSelectedButton() !== ui.Button.OK) return;
  var batchId = String(batchPrompt.getResponseText() || '').trim();

  var resolvedCanonicalId = query;
  var resolvedTitle = query;

  // Try matching query against published catalog titles or IDs first
  try {
    var cat = elevateCallWorkerBridge_('pull_published_catalog', {});
    var tests = elevateNormalizeTestsList_(cat.tests);
    var qLower = query.toLowerCase();
    for (var i = 0; i < tests.length; i++) {
      var t = tests[i];
      var tid = String(t.id || '').trim();
      var ttitle = String(t.title || '').trim();
      var rev = Number(t.paperRevision || 1);
      var cid = rev > 1 ? tid + '__r' + rev : tid;
      if (tid === query || cid === query || ttitle.toLowerCase().indexOf(qLower) !== -1) {
        resolvedCanonicalId = cid;
        resolvedTitle = ttitle || cid;
        break;
      }
    }
  } catch (err) {
    // Proceed with direct query string as canonicalId if catalog lookup fails
  }

  var data = elevateCallWorkerBridge_('pull_leaderboard', {
    canonicalId: resolvedCanonicalId,
    includeGuests: true,
    batchId: batchId || undefined,
  });

  var entries = Array.isArray(data.entries) ? data.entries : [];
  var summaryRows = [
    ['Metric', 'Value'],
    ['Test Title', data.testTitle || resolvedTitle],
    ['Canonical ID', data.canonicalId || resolvedCanonicalId],
    ['Batch Filter', batchId || 'All Batches'],
    ['Synced At', new Date().toLocaleString()],
    ['Total Cohort Rows (DO)', entries.length],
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
    'Wrong Question Indices (0-based)',
    'Completed At',
  ]];

  for (var j = 0; j < entries.length; j++) {
    var r = entries[j];
    var wrong = Array.isArray(r.wrongQuestionIndices) && r.wrongQuestionIndices.length > 0
      ? r.wrongQuestionIndices.join('; ')
      : 'None';
    studentRows.push([
      j + 1,
      r.userName || 'Student',
      r.userEmail || 'N/A',
      String(r.attemptMode || 'online').toUpperCase(),
      r.isGuest ? 'Guest' : 'Enrolled / Registered',
      Number(r.score || 0),
      Number(r.totalPoints || 0),
      Number(Number(r.percentage || 0).toFixed(1)),
      elevateFormatMmSs_(r.timeSpentSeconds || 0),
      wrong,
      r.completedAt ? new Date(r.completedAt).toLocaleString() : '',
    ]);
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  elevateWriteTableTab_(ss, 'Summary', summaryRows);
  elevateWriteTableTab_(ss, 'Student Performance', studentRows);
  elevateLogAudit_(
    ss,
    'outbound_sheet',
    'pull_leaderboard',
    'ok',
    'Test=' + resolvedCanonicalId + ' Rows=' + entries.length
  );
  ui.alert(
    'Synced ' + entries.length + ' student record(s) for "' + (data.testTitle || resolvedTitle) + '" into "Summary" & "Student Performance".'
  );
}

function elevatePullRemedialDirectives() {
  var result = elevateCallWorkerBridge_('pull_remedial_directives', {});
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
  elevateWriteTableTab_(ss, 'Remedial Directives', rows);
  elevateLogAudit_(ss, 'outbound_sheet', 'pull_remedial_directives', 'ok', 'Directives=' + list.length);
  SpreadsheetApp.getUi().alert('Synced ' + list.length + ' remedial directives into "Remedial Directives".');
}
