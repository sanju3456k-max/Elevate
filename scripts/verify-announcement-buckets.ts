import assert from 'node:assert/strict';
import {
  BUCKET_MAX_BYTES,
  BUCKET_MAX_ITEMS,
  estimateBucketDocBytes,
  splitAnnouncementsIntoBuckets,
} from '../src/lib/announcementBuckets';
import { FIRESTORE_MAX_DOC_SIZE } from '../src/lib/firestoreDocSizeValidator';
import type { Announcement } from '../src/lms/types';

function makeAnnouncement(i: number, extraPayload = ''): Announcement {
  return {
    id: `ann_test_${i}`,
    title: `Update #${i}`,
    message: `Message body for update #${i} ${extraPayload}`.trim(),
    authorName: 'Master Admin',
    authorRole: 'Master Admin',
    createdAt: 1700000000000 + i * 60_000,
    date: new Date(1700000000000 + i * 60_000).toISOString(),
  };
}

// 1. Test 55 regular announcements -> 3 buckets (20, 20, 15) + 1 deleted tombstone
const list55: Announcement[] = Array.from({ length: 56 }, (_, idx) => makeAnnouncement(idx + 1));
const { manifest, buckets } = splitAnnouncementsIntoBuckets(list55, ['ann_test_10']);

assert.equal(buckets.length, 3, 'Expected 3 buckets for 55 active items');
assert.equal(buckets[0].count, 20);
assert.equal(buckets[0].sealed, true);
assert.equal(buckets[1].count, 20);
assert.equal(buckets[1].sealed, true);
assert.equal(buckets[2].count, 15);
assert.equal(buckets[2].sealed, false);
assert.equal(manifest.activeBucketId, buckets[2].id);
assert.ok(manifest.deletedIds.includes('ann_test_10'));

for (const b of buckets) {
  assert.ok(b.count <= BUCKET_MAX_ITEMS, `Bucket ${b.id} exceeded max items`);
  const bytes = estimateBucketDocBytes(b.id, b.items as Announcement[]);
  assert.ok(bytes < FIRESTORE_MAX_DOC_SIZE, `Bucket ${b.id} exceeded 1 MiB Firestore cap`);
}

// 2. Test large image/base64 payloads -> auto-seals by byte ceiling (~400 KB) before 20 items
const bigPayload = 'A'.repeat(160_000); // ~160 KB each -> max 2 per 400 KB bucket
const bigList: Announcement[] = Array.from({ length: 5 }, (_, idx) =>
  makeAnnouncement(idx + 1, bigPayload)
);
const bigSplit = splitAnnouncementsIntoBuckets(bigList);
assert.ok(bigSplit.buckets.length >= 3, 'Expected byte-based auto-sealing for large payloads');
for (const b of bigSplit.buckets) {
  const bytes = estimateBucketDocBytes(b.id, b.items as Announcement[]);
  assert.ok(bytes <= BUCKET_MAX_BYTES, `Large bucket ${b.id} (${bytes}B) exceeded ${BUCKET_MAX_BYTES}B`);
  assert.ok(bytes < FIRESTORE_MAX_DOC_SIZE, `Large bucket ${b.id} exceeded 1 MiB Firestore cap`);
}

console.log(
  `[verify-announcement-buckets] PASS: 55 items -> ${buckets.length} buckets; 5x160KB items -> ${bigSplit.buckets.length} buckets (all < ${BUCKET_MAX_BYTES}B).`
);
