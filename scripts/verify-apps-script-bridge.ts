import crypto from 'node:crypto';
import {
  encryptAndSignBridgePayload,
  timingSafeEqualHex,
  verifyAndDecryptBridgeEnvelope,
} from '../cloudflare-live-worker/src/appsScriptBridge';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
  console.log(`✅ ${msg}`);
}

/**
 * Exact Node simulation of Google Apps Script `Utilities` signed-Byte[] (`-128..127`)
 * crypto helpers inside `scripts/google-apps-script/ElevateSheetsBridge.gs`.
 * If this passes roundtrip with `appsScriptBridge.ts`, GAS & Cloudflare Worker match byte-for-byte.
 */
function toSignedBytes(buf: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i];
    out.push(v > 127 ? v - 256 : v);
  }
  return out;
}

function gasBytesToHex(bytes: number[]): string {
  return bytes
    .map((b) => (b < 0 ? b + 256 : b).toString(16).padStart(2, '0'))
    .join('');
}

function gasSha256Hex(str: string): string {
  const buf = crypto.createHash('sha256').update(str, 'utf8').digest();
  return gasBytesToHex(toSignedBytes(buf));
}

function gasHmacSha256SignedBytes(msg: string, key: string): number[] {
  const buf = crypto.createHmac('sha256', Buffer.from(key, 'utf8')).update(msg, 'utf8').digest();
  return toSignedBytes(buf);
}

function gasXorKeystream(encKeyStr: string, nonce: string, inputSignedBytes: number[]): number[] {
  const out: number[] = [];
  const blockCount = Math.ceil(inputSignedBytes.length / 32);
  let offset = 0;
  for (let blockIdx = 0; blockIdx < blockCount; blockIdx++) {
    const stream = gasHmacSha256SignedBytes(`${blockIdx}:${nonce}`, encKeyStr);
    const take = Math.min(32, inputSignedBytes.length - offset);
    for (let j = 0; j < take; j++) {
      const xored = (inputSignedBytes[offset + j] & 0xff) ^ (stream[j] & 0xff);
      out.push(xored > 127 ? xored - 256 : xored);
    }
    offset += take;
  }
  return out;
}

function gasBase64Encode(signedBytes: number[]): string {
  const unsigned = Uint8Array.from(signedBytes.map((b) => (b < 0 ? b + 256 : b)));
  return Buffer.from(unsigned).toString('base64');
}

function gasBase64Decode(b64: string): number[] {
  return toSignedBytes(Buffer.from(b64, 'base64'));
}

function gasEncryptAndSign(payloadObj: unknown, hmacSecret: string, timestamp: number, nonce: string) {
  const encKey = gasSha256Hex(`elevate-aes-key-v1:${hmacSecret}`);
  const plainSignedBytes = toSignedBytes(Buffer.from(JSON.stringify(payloadObj), 'utf8'));
  const cipherSignedBytes = gasXorKeystream(encKey, nonce, plainSignedBytes);
  const ciphertextB64 = gasBase64Encode(cipherSignedBytes);
  const canonical = `v1.${timestamp}.${nonce}.${ciphertextB64}`;
  const signature = gasBytesToHex(gasHmacSha256SignedBytes(canonical, hmacSecret));
  return { version: 1, timestamp, nonce, ciphertextB64, signature };
}

function gasVerifyAndDecrypt(envelope: any, hmacSecret: string) {
  const canonical = `v1.${envelope.timestamp}.${envelope.nonce}.${envelope.ciphertextB64}`;
  const expectedSig = gasBytesToHex(gasHmacSha256SignedBytes(canonical, hmacSecret));
  if (!timingSafeEqualHex(expectedSig, envelope.signature)) {
    throw new Error('GAS signature mismatch');
  }
  const encKey = gasSha256Hex(`elevate-aes-key-v1:${hmacSecret}`);
  const cipherSignedBytes = gasBase64Decode(envelope.ciphertextB64);
  const plainSignedBytes = gasXorKeystream(encKey, envelope.nonce, cipherSignedBytes);
  const plainBuf = Buffer.from(Uint8Array.from(plainSignedBytes.map((b) => (b < 0 ? b + 256 : b))));
  return JSON.parse(plainBuf.toString('utf8'));
}

async function run() {
  const sharedSecret = 'super_secret_elevate_256bit_key_2026_test_9911';

  // 1. Worker encrypts -> Simulated GAS decrypts (including multi-block UTF-8 Hindi + math symbols)
  const complexReport = {
    action: 'sync_test_report',
    testId: 'test_math_hindi_01',
    summaryRows: [
      ['Test Title', 'गणित मॉक टेस्ट #1 — ∫(x²+1)dx 🚀'],
      ['Exported Attempts', 42],
    ],
    studentRows: Array.from({ length: 12 }, (_, idx) => [
      idx + 1,
      `छात्र ${idx + 1} (Aarav)`,
      88.5,
      '✅ Passed',
    ]),
  };

  const workerEnvelope = await encryptAndSignBridgePayload(complexReport, { hmacSecret: sharedSecret });
  const gasDecoded = gasVerifyAndDecrypt(workerEnvelope, sharedSecret);
  assert(
    gasDecoded.summaryRows[0][1] === 'गणित मॉक टेस्ट #1 — ∫(x²+1)dx 🚀',
    'Worker -> GAS multi-block UTF-8 Hindi & math payload decrypted losslessly'
  );
  assert(gasDecoded.studentRows.length === 12, 'Worker -> GAS preserved all 12 multi-block rows');

  // 2. Simulated GAS encrypts -> Worker verifies & decrypts (with replay tracking)
  const seenNonces = new Set<string>();
  const mockClaimNonce = async (nonce: string) => {
    if (seenNonces.has(nonce)) return false;
    seenNonces.add(nonce);
    return true;
  };

  const nowMs = Date.now();
  const gasOutbound = gasEncryptAndSign(
    { action: 'pull_enrollments', params: { batchId: 'batch_101' } },
    sharedSecret,
    nowMs,
    'gasnonce_1234567890'
  );

  const workerVerified = await verifyAndDecryptBridgeEnvelope<{ action: string; params: { batchId: string } }>(
    gasOutbound,
    { hmacSecret: sharedSecret },
    { nowMs, claimNonce: mockClaimNonce }
  );
  assert(workerVerified.ok === true, 'GAS -> Worker signed & encrypted request verified');
  if (workerVerified.ok) {
    assert(workerVerified.payload.action === 'pull_enrollments', 'GAS -> Worker action decoded accurately');
    assert(workerVerified.payload.params.batchId === 'batch_101', 'GAS -> Worker params decoded accurately');
  }

  // 3. Security Rejection Checks
  // 3A. Replay Attack
  const replayRes = await verifyAndDecryptBridgeEnvelope(
    gasOutbound,
    { hmacSecret: sharedSecret },
    { nowMs: nowMs + 1000, claimNonce: mockClaimNonce }
  );
  assert(
    replayRes.ok === false && replayRes.status === 401 && replayRes.reason.includes('Replay'),
    'Duplicate nonce rejected as replay attack (401)'
  );

  // 3B. Expired Timestamp (> 90s skew)
  const expiredRes = await verifyAndDecryptBridgeEnvelope(
    gasEncryptAndSign({ action: 'ping' }, sharedSecret, nowMs - 120_000, 'freshnonce_99887766'),
    { hmacSecret: sharedSecret },
    { nowMs }
  );
  assert(expiredRes.ok === false && expiredRes.status === 401, 'Expired timestamp (> 90s) rejected (401)');

  // 3C. Tampered Ciphertext
  const tampered = {
    ...gasEncryptAndSign({ action: 'ping' }, sharedSecret, nowMs, 'freshnonce_tamper01'),
    ciphertextB64: Buffer.from('tampered_payload_bytes').toString('base64'),
  };
  const tamperedRes = await verifyAndDecryptBridgeEnvelope(tampered, { hmacSecret: sharedSecret }, { nowMs });
  assert(
    tamperedRes.ok === false && tamperedRes.status === 401 && tamperedRes.reason.includes('signature'),
    'Tampered ciphertext rejected with HMAC mismatch (401)'
  );

  // 3D. Wrong Secret (Rogue Apps Script)
  const rogue = gasEncryptAndSign({ action: 'pull_enrollments' }, 'rogue_attacker_secret_000', nowMs, 'roguenonce_11223344');
  const rogueRes = await verifyAndDecryptBridgeEnvelope(rogue, { hmacSecret: sharedSecret }, { nowMs });
  assert(rogueRes.ok === false && rogueRes.status === 401, 'Rogue Apps Script using wrong secret rejected (401)');

  console.log('\n🎉 All Zero-Trust Apps Script Bridge crypto & security checks passed!');
}

run().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
