import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  query,
  where,
  limit,
  arrayUnion,
  arrayRemove,
  increment,
} from 'firebase/firestore';
import { db, sanitizeForFirestore } from './firebase';
import { registerStudentEmailInDirectory } from './tenantFirebase';
import { getActiveAppInstituteIdOrPrimary } from './masterWorkspace';
import { secureStorage } from './secureStorage';
import type { Batch, BatchEnrollment, Chapter, Lecture } from '../lms/types';
import { INITIAL_BATCHES } from '../lms/initialData';
import { obfuscateVideoKey, obfuscateBatchPdfNotes } from '../lms/security';
import { isDeprecatedTest } from './masterAccount';
import { isFeatureEnabled } from '../config/featureSwitches';
import {
  isCloudflareApiConfigured,
  cfGetMyEnrollments,
  cfListAdminEnrollments,
  cfUpsertEnrollment,
  cfRevokeEnrollment,
  cfSeedEnrollments,
  cfFetchBatchManifest,
  cfPutBatchManifest,
  cfDeleteCatalogTest,
  cfFetchBatchCurriculum,
  cfSaveBatchCurriculum,
  cfSaveBatchDirectory,
  cfSavePublicBootstrap,
} from './cloudflareApiClient';

export const cleanKeyForFirestore = (str: string): string => {
  return str.toLowerCase().trim().replace(/[^a-z0-9]/g, '_');
};

// -------------------------------------------------------------
// Enterprise Multi-Tier Caching & Beacon Constants
// -------------------------------------------------------------
export const BATCH_CACHE_KEY = 'math_mock_batches_cache';
export const BATCH_CACHE_TIME_KEY = 'math_mock_batches_cache_time';
export const BATCH_CACHE_BEACON_KEY = 'math_mock_batches_beacon';
export const BATCH_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes fresh L1 TTL

export const ALL_ENROLLMENTS_CACHE_KEY = 'math_mock_all_enrollments_cache';
export const ALL_ENROLLMENTS_CACHE_TIME_KEY = 'math_mock_all_enrollments_time';
export const ALL_ENROLLMENTS_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes fresh L1 TTL

export const BATCH_CURRICULUM_REV_PREFIX = 'math_mock_batch_rev_';

export function getCachedBatchCatalogBeacon(): string {
  try {
    return secureStorage.getItem(BATCH_CACHE_BEACON_KEY) || '';
  } catch {
    return '';
  }
}

export function setCachedBatchCatalogBeacon(beacon: string): void {
  if (!beacon) return;
  try {
    secureStorage.setItem(BATCH_CACHE_BEACON_KEY, beacon);
  } catch {}
}

export function getCachedBatchRevision(batchId: string): number {
  if (!batchId) return 0;
  try {
    return Number(secureStorage.getItem(`${BATCH_CURRICULUM_REV_PREFIX}${batchId}`)) || 0;
  } catch {
    return 0;
  }
}

export function setCachedBatchRevision(batchId: string, rev: number): void {
  if (!batchId || !rev) return;
  try {
    secureStorage.setItem(`${BATCH_CURRICULUM_REV_PREFIX}${batchId}`, String(rev));
  } catch {}
}

/**
 * Updates the lightweight 1-document catalog beacon to signal changes to all clients
 * without forcing them to poll or scan the whole collection.
 * When `batchId` is provided, only bumps that batch's curriculum revision without invalidating
 * the top-level batch list cache.
 */
export async function touchBatchCatalogBeacon(batchId?: string): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date().toISOString();

  if (!batchId) {
    // Batch-level change: invalidate local L1 batch list cache
    try {
      secureStorage.removeItem(BATCH_CACHE_KEY);
      secureStorage.removeItem(BATCH_CACHE_TIME_KEY);
      secureStorage.removeItem(BATCH_CACHE_BEACON_KEY);
    } catch {}
  } else {
    setCachedBatchRevision(batchId, nowMs);
  }

  try {
    const metaRef = doc(db, 'master_catalog', 'batch_catalog_meta');
    if (batchId) {
      await setDoc(metaRef, {
        batchRevisions: {
          [cleanKeyForFirestore(batchId)]: nowMs,
        },
        curriculumUpdatedAt: nowMs,
      }, { merge: true });
    } else {
      await setDoc(metaRef, {
        lastUpdatedAt: nowIso,
        updatedAt: nowMs,
      }, { merge: true });
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ catalogMetaUpdatedAt: nowIso }).catch(() => {});
      }
    }
  } catch (e) {
    console.warn('Silent notice: batch catalog beacon touch:', e);
  }
}

/**
 * 1. Sync a batch to Cloud Firestore: /batches/{batchId}
 * Also initializes the authoritative roster document: /batches/{batchId}/access/roster
 */
export async function syncBatchToFirestore(batch: Batch): Promise<{ success: boolean; error?: string }> {
  if (!batch || !batch.id) return { success: false, error: 'Invalid batch structure' };
  try {
    const batchRef = doc(db, 'batches', batch.id);
    const now = new Date().toISOString();
    const batchData = sanitizeForFirestore({
      ...batch,
      updatedAt: now,
      createdAt: (batch as any).createdAt || now,
    });
    await setDoc(batchRef, batchData, { merge: true });

    // Initialize the authoritative roster document in the batch collection hierarchy
    try {
      const rosterRef = doc(db, 'batches', batch.id, 'access', 'roster');
      const rosterSnap = await getDoc(rosterRef);
      if (!rosterSnap.exists()) {
        await setDoc(rosterRef, sanitizeForFirestore({
          batchId: batch.id,
          batchTitle: batch.title,
          totalStudents: 0,
          allowedEmails: [],
          allowedPhones: [],
          allowedUids: [],
          students: {},
          createdAt: now,
          updatedAt: now,
        }));
      }
    } catch (rosterErr) {
      console.warn('Roster document initialization notice:', rosterErr);
    }

    // Initialize starter curriculum if none exists
    try {
      const chapCol = collection(db, 'batches', batch.id, 'chapters');
      const chapSnap = await getDocs(chapCol);
      if (chapSnap.empty) {
        const starterChapId = `chap_${batch.id}_01`;
        const starterLecId = `lec_${batch.id}_01`;
        const starterChap: Chapter = {
          id: starterChapId,
          batchId: batch.id,
          subjectId: 'sub_math_01',
          title: 'Chapter 01: Concept Mastery & Foundation',
          description: `Core curriculum module with video lessons and study materials for ${batch.title}.`,
          order: 1,
        };
        const starterLec: Lecture = {
          id: starterLecId,
          batchId: batch.id,
          subjectId: 'sub_math_01',
          chapterId: starterChapId,
          title: 'Lecture 01: Course Orientation & Core Problem Solving',
          description: 'Comprehensive coaching lecture covering foundational derivations, problem-solving shortcuts, and formula charts.',
          durationMinutes: 45,
          videoSourceType: 'youtube',
          encryptedVideoId: obfuscateVideoKey('WUvTyaaNkzM'), // High quality visual sample video key
          thumbnailUrl: 'https://i.ytimg.com/vi/WUvTyaaNkzM/hqdefault.jpg',
          order: 1,
          isFreePreview: false,
          pdfNotes: [
            {
              id: `pdf_${Date.now()}`,
              title: `${batch.title} - Chapter 01 DPP & Formula Notes.pdf`,
              url: '#',
              size: '1.8 MB',
              pages: 6,
              type: 'pdf',
            },
          ],
          milestones: [
            { id: 'm1', seconds: 0, title: '01. Lecture Roadmap & Key Formulae' },
            { id: 'm2', seconds: 180, title: '02. Step-by-Step Derivation' },
            { id: 'm3', seconds: 480, title: '03. Exam Pattern Question Solving' },
          ],
          faculty: {
            name: batch.instructor?.name || 'Sanju Kumar',
            designation: batch.instructor?.designation || 'Master Faculty',
            avatarUrl: batch.instructor?.avatarUrl || '',
          },
          createdAt: now,
        };
        await syncChapterToFirestore(batch.id, starterChap);
        await syncLectureToFirestore(batch.id, starterLec);
      }
    } catch (curricErr) {
      console.warn('Starter curriculum initialization notice:', curricErr);
    }

    // Seed an empty D1 manifest & batch title for newly created batches
    if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
      void (async () => {
        const wsId = (batch as any).workspaceId || 'primary';
        if (batch.title) {
          await cfSaveBatchDirectory([{ id: batch.id, title: batch.title, workspaceId: wsId }], wsId, true).catch(() => {});
        }
        const existing = await cfFetchBatchManifest(batch.id, true).catch(() => null);
        if (!existing) {
          await cfPutBatchManifest(batch.id, [], wsId).catch(() => {});
        }
      })();
    }

    // Invalidate local batch cache and update catalog beacon in background
    touchBatchCatalogBeacon().catch(() => {});
    return { success: true };
  } catch (error: any) {
    console.error('Failed to sync batch to Firestore:', error);
    return { success: false, error: error?.message || 'Firestore batch write failed' };
  }
}

/**
 * 2. Delete a batch from Cloud Firestore: /batches/{batchId}
 */
export async function deleteBatchFromFirestore(batchId: string): Promise<void> {
  if (!batchId) return;
  try {
    const batchRef = doc(db, 'batches', batchId);
    await deleteDoc(batchRef);
    touchBatchCatalogBeacon().catch(() => {});
  } catch (error) {
    console.warn('Failed to delete batch from Firestore:', error);
  }
}

/**
 * 3. Fetch all active published batches from Cloud Firestore
 * Enterprise Multi-Tier Caching (L1 LocalStorage TTL -> 1-doc Beacon Check -> Full collection scan only on change)
 */
export async function fetchBatchesFromFirestore(options?: { forceRefresh?: boolean }): Promise<Batch[]> {
  const now = Date.now();

  // Tier 1: Fresh in-memory / encrypted secureStorage check (< 5 minutes TTL)
  if (!options?.forceRefresh && typeof window !== 'undefined') {
    try {
      const cachedStr = secureStorage.getItem(BATCH_CACHE_KEY);
      const cacheTimeStr = secureStorage.getItem(BATCH_CACHE_TIME_KEY);
      if (cachedStr && cacheTimeStr) {
        const age = now - Number(cacheTimeStr);
        if (age < BATCH_CACHE_TTL_MS) {
          const parsed = JSON.parse(cachedStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed; // 0 Firestore reads!
          }
        }
      }
    } catch {}
  }

  // Tier 2: Check 1-Document Revision Beacon before reading entire collection
  if (!options?.forceRefresh && typeof window !== 'undefined') {
    try {
      const cachedStr = secureStorage.getItem(BATCH_CACHE_KEY);
      const cachedBeacon = secureStorage.getItem(BATCH_CACHE_BEACON_KEY);
      if (cachedStr && cachedBeacon) {
        const metaRef = doc(db, 'master_catalog', 'batch_catalog_meta');
        const metaSnap = await getDoc(metaRef).catch(() => null);
        if (metaSnap && metaSnap.exists()) {
          const serverBeacon = metaSnap.data()?.lastUpdatedAt || '';
          if (serverBeacon && serverBeacon === cachedBeacon) {
            // Server catalog hasn't changed! Re-stamp TTL and return cached (1 read instead of N reads)
            secureStorage.setItem(BATCH_CACHE_TIME_KEY, String(now));
            const parsed = JSON.parse(cachedStr);
            if (Array.isArray(parsed) && parsed.length > 0) {
              return parsed;
            }
          }
        }
      }
    } catch {}
  }

  // Tier 3: Fetch bounded collection when cache is missing, expired, or forced
  try {
    const batchesCol = query(collection(db, 'batches'), limit(200));
    const snap = await getDocs(batchesCol);
    if (!snap.empty) {
      const cloudBatches: Batch[] = [];
      snap.forEach((d) => {
        const data = d.data();
        cloudBatches.push({
          id: d.id,
          title: data.title || 'Coaching Batch',
          tagline: data.tagline || '',
          description: data.description || '',
          category: data.category || 'Coaching',
          price: Number(data.price) || 0,
          originalPrice: Number(data.originalPrice) || Number(data.price) || 0,
          bannerUrl: data.bannerUrl || '',
          thumbnailUrl: data.thumbnailUrl || data.bannerUrl || '',
          instructor: {
            name: data.instructor?.name || 'Sanju Kumar',
            designation: data.instructor?.designation || 'Master Faculty',
            avatarUrl: data.instructor?.avatarUrl || '',
          },
          validityDays: Number(data.validityDays) || 365,
          startDate: data.startDate || new Date().toISOString(),
          rating: Number(data.rating) || 5.0,
          enrolledStudentsCount: Number(data.enrolledStudentsCount) || 0,
          isPublished: data.isPublished !== false,
          allowGuestAccess: !!data.allowGuestAccess,
          enableGuestTestRankings: !!data.enableGuestTestRankings,
          isPrivateRosterOnly: !!data.isPrivateRosterOnly,
          workspaceId: data.workspaceId || undefined,
          ownerEmail: data.ownerEmail || undefined,
          createdAt: data.createdAt || undefined,
          updatedAt: data.updatedAt || undefined,
        });
      });

      // Update multi-tier encrypted cache
      if (typeof window !== 'undefined') {
        try {
          secureStorage.setItem(BATCH_CACHE_KEY, JSON.stringify(cloudBatches));
          secureStorage.setItem(BATCH_CACHE_TIME_KEY, String(now));
          const latestBatchTime = cloudBatches.reduce((acc, b: any) => (b.updatedAt && b.updatedAt > acc ? b.updatedAt : acc), '');
          if (latestBatchTime && !secureStorage.getItem(BATCH_CACHE_BEACON_KEY)) {
            secureStorage.setItem(BATCH_CACHE_BEACON_KEY, latestBatchTime);
          }
        } catch {}
      }

      return cloudBatches;
    }
  } catch (error) {
    console.warn('Failed to fetch batches from Firestore, using initial fallback:', error);
  }

  // Fallback to encrypted cache if available on network error
  if (typeof window !== 'undefined') {
    try {
      const cachedStr = secureStorage.getItem(BATCH_CACHE_KEY);
      if (cachedStr) {
        const parsed = JSON.parse(cachedStr);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
  }

  return INITIAL_BATCHES;
}

/**
 * 4. Enroll student in Cloud Firestore:
 * Writes to top-level /batch_enrollments and batch-scoped /batches/{batchId}/enrollments
 */
export async function enrollStudentInFirestore(params: {
  batchId: string;
  batchTitle?: string;
  contact: string;
  name?: string;
  validityDays?: number;
}): Promise<{ success: boolean; enrollment: BatchEnrollment; error?: string }> {
  const { batchId, batchTitle = 'Batch', contact, name, validityDays = 365 } = params;
  const cleanedContact = contact.trim().toLowerCase();
  const isEmail = cleanedContact.includes('@');
  const cleanContactKey = cleanKeyForFirestore(cleanedContact);
  const enrollmentKey = `${batchId}__${cleanContactKey}`;

  const studentName = name?.trim() || (isEmail ? cleanedContact.split('@')[0] : `Student ${cleanedContact.slice(-4)}`);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const enrollmentRecord: BatchEnrollment = {
    id: enrollmentKey,
    batchId,
    userId: `usr_${cleanContactKey}`,
    studentName,
    studentEmail: isEmail ? cleanedContact : undefined,
    studentPhone: !isEmail ? cleanedContact : undefined,
    enrolledAt: now.split('T')[0],
    expiresAt,
    status: 'active',
  };

  try {
    const firestoreData = sanitizeForFirestore({
      ...enrollmentRecord,
      batchTitle,
      updatedAt: now,
    });

    // Phase 2: Cloudflare D1 enrollment ledger (primary unlimited SQL ledger)
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      const cfOk = await cfUpsertEnrollment({
        ...enrollmentRecord,
        batchTitle,
        workspaceId: getActiveAppInstituteIdOrPrimary(),
        updatedAt: now,
      }).catch(() => false);
      if (!cfOk) {
        console.warn(`Cloudflare D1 enrollment upsert failed for ${enrollmentKey}; relying on Firestore dual-write.`);
      }
    }

    // Always dual-write to Firestore so firestore.rules (isEnrolledInBatch) & roster stay in sync
    // 1. Fast Global Index: /batch_enrollments/{batchId}__{studentEmailSafe}
    await setDoc(doc(db, 'batch_enrollments', enrollmentKey), firestoreData, { merge: true });

    // 2. Authoritative Batch Roster Manifest Document: /batches/{batchId}/access/roster (Single-Doc Source of Truth)
    try {
      const rosterRef = doc(db, 'batches', batchId, 'access', 'roster');
      const rosterSnap = await getDoc(rosterRef).catch(() => null);
      const existingRoster = rosterSnap?.exists() ? rosterSnap.data() : {};
      const existingEmails: string[] = Array.isArray(existingRoster?.allowedEmails) ? existingRoster.allowedEmails : [];
      const existingPhones: string[] = Array.isArray(existingRoster?.allowedPhones) ? existingRoster.allowedPhones : [];
      const existingStudents = (existingRoster?.students && typeof existingRoster.students === 'object') ? existingRoster.students : {};

      const updatedEmails = isEmail && !existingEmails.includes(cleanedContact)
        ? [...existingEmails, cleanedContact]
        : existingEmails;
      const updatedPhones = !isEmail && !existingPhones.includes(cleanedContact)
        ? [...existingPhones, cleanedContact]
        : existingPhones;

      const studentMapEntry = {
        id: enrollmentKey,
        studentName,
        studentEmail: isEmail ? cleanedContact : null,
        studentPhone: !isEmail ? cleanedContact : null,
        enrolledAt: now.split('T')[0],
        expiresAt,
        validityDays,
        status: 'active',
      };

      // Keep roster document bounded to recent 200 students to strictly prevent exceeding Firestore's 1MB limit at 5k-50k scale.
      // /batch_enrollments/{enrollmentKey} remains the 100% unbounded, authoritative record for every enrolled student.
      const studentKeys = Object.keys(existingStudents);
      let boundedStudents: Record<string, any> = {
        ...existingStudents,
        [cleanContactKey]: studentMapEntry,
      };
      if (studentKeys.length > 200) {
        const sortedEntries = Object.entries(boundedStudents)
          .sort((a, b) => ((b[1] as any)?.enrolledAt || '').localeCompare((a[1] as any)?.enrolledAt || ''))
          .slice(0, 150);
        boundedStudents = Object.fromEntries(sortedEntries);
      }

      const totalCalculated = Math.max(
        (Number(existingRoster?.totalStudents) || 0) + (existingStudents[cleanContactKey] ? 0 : 1),
        studentKeys.length + (existingStudents[cleanContactKey] ? 0 : 1)
      );

      const updatedRoster = sanitizeForFirestore({
        batchId,
        batchTitle,
        updatedAt: now,
        totalStudents: totalCalculated,
        allowedEmails: updatedEmails.slice(-300),
        allowedPhones: updatedPhones.slice(-300),
        students: boundedStudents,
      });

      await setDoc(rosterRef, updatedRoster, { merge: true });
    } catch (rosterErr) {
      console.warn('Batch access roster update notice:', rosterErr);
    }

    // 3. Atomically increment batch student count in Firestore (Zero-Read atomic mutation)
    try {
      const batchRef = doc(db, 'batches', batchId);
      await updateDoc(batchRef, {
        enrolledStudentsCount: increment(1),
        updatedAt: now,
      }).catch(async (updErr: any) => {
        if (updErr?.code === 'not-found' || String(updErr?.message || updErr).includes('No document to update')) {
          await setDoc(batchRef, sanitizeForFirestore({
            id: batchId,
            title: batchTitle,
            enrolledStudentsCount: 1,
            updatedAt: now,
            createdAt: now,
            isPublished: true,
          }), { merge: true });
        }
      });
    } catch (countErr) {
      console.warn('Batch student count update notice:', countErr);
    }

    // 4. Update student's user profile if registered & record in central email_directory
    if (isEmail) {
      registerStudentEmailInDirectory(cleanedContact, getActiveAppInstituteIdOrPrimary()).catch(() => {});
      try {
        const userQ = query(collection(db, 'users'), where('email', '==', cleanedContact));
        const userSnap = await getDocs(userQ);
        userSnap.forEach(async (uDoc) => {
          await updateDoc(doc(db, 'users', uDoc.id), {
            enrolledBatchIds: arrayUnion(batchId),
          }).catch(() => {});
        });
      } catch {}
    }

    // Invalidate local enrollment & curriculum caches
    try {
      secureStorage.removeItem(ALL_ENROLLMENTS_CACHE_KEY);
      secureStorage.removeItem(ALL_ENROLLMENTS_CACHE_TIME_KEY);
      secureStorage.removeItem(`math_mock_student_enrollments_${cleanedContact}`);
      secureStorage.removeItem(`math_mock_student_enrollments_${cleanedContact}_time`);
      secureStorage.removeItem(`math_mock_batch_curr_time_${batchId}`);
      secureStorage.removeItem(`math_mock_batch_curr_access_${batchId}`);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`elevate_cf_curr_v1_${batchId}_0`);
        localStorage.removeItem(`elevate_cf_curr_v1_${batchId}_1`);
      }
    } catch {}

    return { success: true, enrollment: enrollmentRecord };
  } catch (error: any) {
    console.error('Failed to commit enrollment to Cloud Firestore:', error);
    return { success: false, enrollment: enrollmentRecord, error: error?.message || String(error) };
  }
}

/**
 * 5. Revoke student access in Cloud Firestore (Exhaustive & Permanent)
 */
export async function revokeStudentInFirestore(batchId: string, contact: string): Promise<void> {
  const cleanedContact = (contact || '').trim().toLowerCase();
  if (!batchId || !cleanedContact) return;

  const isEmail = cleanedContact.includes('@');
  const cleanContactKey = cleanKeyForFirestore(cleanedContact);
  const enrollmentKey = `${batchId}__${cleanContactKey}`;
  const now = new Date().toISOString();

  try {
    // Phase 2: Revoke from Cloudflare D1 primary SQL ledger
    let revokedInD1 = false;
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      revokedInD1 = await cfRevokeEnrollment(
        batchId,
        cleanedContact,
        getActiveAppInstituteIdOrPrimary()
      ).catch(() => false);
    }

    let remainingCount = 0;
    // Always dual-delete from Firestore so firestore.rules (isEnrolledInBatch),
    // roster manifest, and Firestore fallback queries never resurrect a revoked enrollment.
    // 1. Delete from fast global index (/batch_enrollments)
    await deleteDoc(doc(db, 'batch_enrollments', enrollmentKey)).catch(() => {});

    // Secondary cleanup: query batch_enrollments to ensure any record for this batch & contact is wiped
    try {
      const qCol = collection(db, 'batch_enrollments');
      const q = isEmail
        ? query(qCol, where('batchId', '==', batchId), where('studentEmail', '==', cleanedContact))
        : query(qCol, where('batchId', '==', batchId), where('studentPhone', '==', cleanedContact));
      const qSnap = await getDocs(q);
      for (const d of qSnap.docs) {
        await deleteDoc(doc(db, 'batch_enrollments', d.id)).catch(() => {});
      }
    } catch (cleanErr) {
      console.warn('batch_enrollments secondary purge notice:', cleanErr);
    }

    // 2. Delete from batch subcollection (/batches/{batchId}/enrollments) if lingering
    await deleteDoc(doc(db, 'batches', batchId, 'enrollments', cleanContactKey)).catch(() => {});

    // 3. Update authoritative batch roster manifest (/batches/{batchId}/access/roster)
    try {
      const rosterRef = doc(db, 'batches', batchId, 'access', 'roster');
      const rosterSnap = await getDoc(rosterRef).catch(() => null);
      if (rosterSnap?.exists()) {
        const existingRoster = rosterSnap.data() || {};
        const existingEmails: string[] = Array.isArray(existingRoster?.allowedEmails) ? existingRoster.allowedEmails : [];
        const existingPhones: string[] = Array.isArray(existingRoster?.allowedPhones) ? existingRoster.allowedPhones : [];
        const existingStudents = (existingRoster?.students && typeof existingRoster.students === 'object')
          ? { ...existingRoster.students }
          : {};

        // Case-insensitive filtering
        const updatedEmails = existingEmails.filter((e) => e && e.toLowerCase().trim() !== cleanedContact);
        const updatedPhones = existingPhones.filter((p) => p && p.trim() !== cleanedContact);

        // Purge student from map
        delete existingStudents[cleanContactKey];
        Object.keys(existingStudents).forEach((k) => {
          const s = existingStudents[k];
          if (
            (s?.studentEmail && s.studentEmail.toLowerCase().trim() === cleanedContact) ||
            (s?.studentPhone && s.studentPhone.trim() === cleanedContact) ||
            s?.userId === contact
          ) {
            delete existingStudents[k];
          }
        });

        remainingCount = Object.keys(existingStudents).length;

        await setDoc(
          rosterRef,
          sanitizeForFirestore({
            ...existingRoster,
            batchId,
            allowedEmails: updatedEmails,
            allowedPhones: updatedPhones,
            students: existingStudents,
            totalStudents: remainingCount,
            updatedAt: now,
          })
        );
      }
    } catch (rErr) {
      console.warn('Roster revoke update notice:', rErr);
    }

    // 4. Atomically decrement batch student count in Firestore (Zero-Read atomic mutation)
    try {
      const batchRef = doc(db, 'batches', batchId);
      await updateDoc(batchRef, {
        enrolledStudentsCount: remainingCount > 0 ? remainingCount : increment(-1),
        updatedAt: now,
      }).catch(() => {});
    } catch (countErr) {
      console.warn('Batch count atomic decrement notice:', countErr);
    }

    // 5. Purge batchId from student's user profile document in Firestore (/users)
    try {
      const usersCol = collection(db, 'users');
      const userQ = isEmail
        ? query(usersCol, where('email', '==', cleanedContact))
        : query(usersCol, where('phone', '==', cleanedContact));
      const userSnap = await getDocs(userQ);
      for (const uDoc of userSnap.docs) {
        await updateDoc(doc(db, 'users', uDoc.id), {
          enrolledBatchIds: arrayRemove(batchId),
          updatedAt: now,
        }).catch(() => {});
      }
    } catch (userErr) {
      console.warn('Student user doc batch revocation notice:', userErr);
    }

    // Invalidate local enrollment & curriculum caches
    try {
      secureStorage.removeItem(ALL_ENROLLMENTS_CACHE_KEY);
      secureStorage.removeItem(ALL_ENROLLMENTS_CACHE_TIME_KEY);
      secureStorage.removeItem(`math_mock_student_enrollments_${cleanedContact}`);
      secureStorage.removeItem(`math_mock_student_enrollments_${cleanedContact}_time`);
      secureStorage.removeItem(`math_mock_batch_curr_time_${batchId}`);
      secureStorage.removeItem(`math_mock_batch_curr_access_${batchId}`);
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`elevate_cf_curr_v1_${batchId}_0`);
        localStorage.removeItem(`elevate_cf_curr_v1_${batchId}_1`);
      }
    } catch {}
  } catch (error) {
    console.warn('Failed to revoke enrollment in Firestore:', error);
  }
}

/**
 * 6. Fetch student enrollments from Cloud Firestore by email or phone (1 Read Query)
 * Equipped with 3-minute L1 cache and strict limit(50) bounding.
 */
export async function fetchStudentEnrollmentsFromFirestore(
  email?: string | null,
  phone?: string | null,
  options?: { forceRefresh?: boolean }
): Promise<{ batchIds: string[]; enrollments: BatchEnrollment[] }> {
  const cleanEmail = email ? email.toLowerCase().trim() : null;
  const cleanPhone = phone ? phone.trim() : null;

  if (!cleanEmail && !cleanPhone) {
    return { batchIds: [], enrollments: [] };
  }

  const cacheKey = `math_mock_student_enrollments_${cleanEmail || cleanPhone}`;
  const cacheTimeKey = `${cacheKey}_time`;
  const now = Date.now();

  // Tier 1: Short-lived non-empty cache check (< 2 mins); never cache empty enrollments
  if (!options?.forceRefresh) {
    try {
      const cachedStr = secureStorage.getItem(cacheKey);
      const cacheTimeStr = secureStorage.getItem(cacheTimeKey);
      if (cachedStr && cacheTimeStr && (now - Number(cacheTimeStr) < 2 * 60 * 1000)) {
        const parsed = JSON.parse(cachedStr);
        if (Array.isArray(parsed?.batchIds) && parsed.batchIds.length > 0) {
          return parsed;
        }
      }
    } catch {}
  }

  try {
    // Phase 2: Cloudflare D1 enrollment check first
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      const cfEnr = await cfGetMyEnrollments(cleanPhone || undefined);
      if (cfEnr && Array.isArray(cfEnr.enrollments) && cfEnr.enrollments.length > 0) {
        const result = {
          batchIds: cfEnr.batchIds || Array.from(new Set(cfEnr.enrollments.map((e: any) => e.batchId))),
          enrollments: cfEnr.enrollments as BatchEnrollment[],
        };
        try {
          secureStorage.setItem(cacheKey, JSON.stringify(result));
          secureStorage.setItem(cacheTimeKey, String(now));
        } catch {}
        return result;
      }
    }

    const batchEnrollmentsCol = collection(db, 'batch_enrollments');
    const matchedEnrollments: BatchEnrollment[] = [];
    const matchedBatchIds = new Set<string>();

    if (cleanEmail) {
      const qEmail = query(
        batchEnrollmentsCol,
        where('studentEmail', '==', cleanEmail),
        where('status', '==', 'active'),
        limit(50)
      );
      const snap = await getDocs(qEmail);
      snap.forEach((d) => {
        const data = d.data();
        matchedBatchIds.add(data.batchId);
        matchedEnrollments.push({
          id: d.id,
          batchId: data.batchId,
          userId: data.userId || `usr_${cleanKeyForFirestore(cleanEmail)}`,
          studentName: data.studentName || cleanEmail.split('@')[0],
          studentEmail: data.studentEmail || cleanEmail,
          studentPhone: data.studentPhone,
          enrolledAt: data.enrolledAt || new Date().toISOString(),
          expiresAt: data.expiresAt,
          status: 'active',
        });
      });
    }

    if (cleanPhone) {
      const qPhone = query(
        batchEnrollmentsCol,
        where('studentPhone', '==', cleanPhone),
        where('status', '==', 'active'),
        limit(50)
      );
      const snap = await getDocs(qPhone);
      snap.forEach((d) => {
        const data = d.data();
        matchedBatchIds.add(data.batchId);
        matchedEnrollments.push({
          id: d.id,
          batchId: data.batchId,
          userId: data.userId || `usr_${cleanKeyForFirestore(cleanPhone)}`,
          studentName: data.studentName || cleanPhone,
          studentEmail: data.studentEmail,
          studentPhone: data.studentPhone || cleanPhone,
          enrolledAt: data.enrolledAt || new Date().toISOString(),
          expiresAt: data.expiresAt,
          status: 'active',
        });
      });
    }

    const result = {
      batchIds: Array.from(matchedBatchIds),
      enrollments: matchedEnrollments,
    };

    try {
      secureStorage.setItem(cacheKey, JSON.stringify(result));
      secureStorage.setItem(cacheTimeKey, String(now));
    } catch {}

    return result;
  } catch (error) {
    console.warn('Error reading student enrollments from Firestore:', error);
    try {
      const cachedStr = secureStorage.getItem(cacheKey);
      if (cachedStr) return JSON.parse(cachedStr);
    } catch {}
    return { batchIds: [], enrollments: [] };
  }
}

/**
 * 6b. Fetch ALL active enrollments across all batches for Master Admin
 * Equipped with 3-minute L1 cache.
 */
export async function fetchAllEnrollmentsFromFirestore(options?: { forceRefresh?: boolean }): Promise<BatchEnrollment[]> {
  const now = Date.now();
  if (!options?.forceRefresh && typeof window !== 'undefined') {
    try {
      const cached = secureStorage.getItem(ALL_ENROLLMENTS_CACHE_KEY);
      const cacheTime = secureStorage.getItem(ALL_ENROLLMENTS_CACHE_TIME_KEY);
      if (cached && cacheTime && (now - Number(cacheTime) < ALL_ENROLLMENTS_CACHE_TTL_MS)) {
        return JSON.parse(cached);
      }
    } catch {}
  }

  try {
    // Phase 2: Cloudflare D1 admin global enrollment fetch
    let cfAllEmpty = false;
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      const cfList = await cfListAdminEnrollments({ workspaceId: getActiveAppInstituteIdOrPrimary() });
      if (cfList) {
        if (cfList.length > 0) {
          const mapped = cfList as BatchEnrollment[];
          if (typeof window !== 'undefined') {
            try {
              secureStorage.setItem(ALL_ENROLLMENTS_CACHE_KEY, JSON.stringify(mapped));
              secureStorage.setItem(ALL_ENROLLMENTS_CACHE_TIME_KEY, String(now));
            } catch {}
          }
          return mapped;
        }
        cfAllEmpty = true;
      }
    }

    const snap = await getDocs(query(collection(db, 'batch_enrollments'), where('status', '==', 'active'), limit(2000)));
    const result: BatchEnrollment[] = [];
    snap.forEach((d) => {
      const data = d.data();
      if (data.status === 'active') {
        result.push({
          id: d.id,
          batchId: data.batchId,
          userId: data.userId || d.id,
          studentName: data.studentName || 'Student',
          studentEmail: data.studentEmail,
          studentPhone: data.studentPhone,
          enrolledAt: data.enrolledAt || new Date().toISOString(),
          expiresAt: data.expiresAt,
          status: 'active',
        });
      }
    });

    if (typeof window !== 'undefined') {
      try {
        secureStorage.setItem(ALL_ENROLLMENTS_CACHE_KEY, JSON.stringify(result));
        secureStorage.setItem(ALL_ENROLLMENTS_CACHE_TIME_KEY, String(now));
      } catch {}
    }

    if (cfAllEmpty && result.length > 0) {
      void cfSeedEnrollments(result, getActiveAppInstituteIdOrPrimary()).catch(() => {});
    }

    return result;
  } catch (err) {
    console.warn('Failed to fetch all enrollments from Firestore:', err);
    try {
      const cached = secureStorage.getItem(ALL_ENROLLMENTS_CACHE_KEY);
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  }
}

/**
 * 7. Fetch all active enrollments for a specific batch:
 * First attempts 1-read fetch from /batches/{batchId}/access/roster,
 * then falls back to /batches/{batchId}/enrollments subcollection.
 */
export async function fetchBatchEnrollmentsFromFirestore(batchId: string): Promise<BatchEnrollment[]> {
  if (!batchId) return [];
  let rosterFallbackList: BatchEnrollment[] = [];
  let totalReported = 0;
  try {
    // Phase 2: Cloudflare D1 batch enrollment fetch
    let cfBatchEmpty = false;
    if (isFeatureEnabled('CLOUDFLARE_REMEDIAL_D1') && isCloudflareApiConfigured()) {
      const cfBatchList = await cfListAdminEnrollments({
        batchId,
        workspaceId: getActiveAppInstituteIdOrPrimary(),
      });
      if (cfBatchList) {
        if (cfBatchList.length > 0) {
          const mapped = cfBatchList as BatchEnrollment[];
          (mapped as any).totalReported = mapped.length;
          return mapped;
        }
        cfBatchEmpty = true;
      }
    }

    // 1. Try reading the authoritative roster document first (1 Document Read)
    try {
      const rosterRef = doc(db, 'batches', batchId, 'access', 'roster');
      const rosterSnap = await getDoc(rosterRef);
      if (rosterSnap.exists()) {
        const rData = rosterSnap.data();
        totalReported = Number(rData?.totalStudents) || 0;
        if (rData && rData.students && typeof rData.students === 'object') {
          const list: BatchEnrollment[] = [];
          Object.values(rData.students).forEach((s: any) => {
            if (s && s.status === 'active') {
              list.push({
                id: s.id || `enr_${batchId}_${s.studentEmail || s.studentPhone}`,
                batchId,
                userId: s.userId || s.id || `usr_${s.studentEmail || s.studentPhone}`,
                studentName: s.studentName || 'Student',
                studentEmail: s.studentEmail || undefined,
                studentPhone: s.studentPhone || undefined,
                enrolledAt: s.enrolledAt || new Date().toISOString(),
                expiresAt: s.expiresAt,
                status: 'active',
              });
            }
          });
          rosterFallbackList = list;
          (rosterFallbackList as any).totalReported = totalReported;
          // If roster holds all students (medium batch), return immediately (1 read)
          if (list.length > 0 && (totalReported === 0 || list.length >= totalReported)) {
            if (cfBatchEmpty) {
              void cfSeedEnrollments(list, getActiveAppInstituteIdOrPrimary()).catch(() => {});
            }
            return list;
          }
        }
      }
    } catch (rosterErr) {
      console.warn(`Roster read fallback for batch ${batchId}:`, rosterErr);
    }

    // 2. Query global batch_enrollments index for complete roster (bounded with limit(1500) for enterprise scale)
    try {
      const batchEnrollmentsCol = collection(db, 'batch_enrollments');
      const qBatch = query(
        batchEnrollmentsCol, 
        where('batchId', '==', batchId), 
        where('status', '==', 'active'),
        limit(1500)
      );
      const snapGlobal = await getDocs(qBatch).catch(() => null);
      if (snapGlobal && !snapGlobal.empty) {
        const result: BatchEnrollment[] = [];
        const seenUids = new Set<string>();
        snapGlobal.forEach((d) => {
          const data = d.data();
          const uid = data.userId || d.id;
          seenUids.add(uid);
          result.push({
            id: d.id,
            batchId: data.batchId || batchId,
            userId: uid,
            studentName: data.studentName || 'Student',
            studentEmail: data.studentEmail,
            studentPhone: data.studentPhone,
            enrolledAt: data.enrolledAt || new Date().toISOString(),
            expiresAt: data.expiresAt,
            status: 'active',
          });
        });
        // Merge any preview roster students not in global collection
        if (rosterFallbackList.length > 0) {
          rosterFallbackList.forEach((rf) => {
            if (!seenUids.has(rf.userId)) {
              seenUids.add(rf.userId);
              result.push(rf);
            }
          });
        }
        (result as any).totalReported = Math.max(totalReported, result.length);
        if (cfBatchEmpty && result.length > 0) {
          void cfSeedEnrollments(result, getActiveAppInstituteIdOrPrimary()).catch(() => {});
        }
        return result;
      }
    } catch (globalErr) {
      console.warn(`Global batch_enrollments index query fallback for batch ${batchId}:`, globalErr);
    }

    // 3. Subcollection fallback
    const enrollmentsCol = collection(db, 'batches', batchId, 'enrollments');
    const snap = await getDocs(enrollmentsCol);
    const result: BatchEnrollment[] = [];
    snap.forEach((d) => {
      const data = d.data();
      if (data.status === 'active') {
        result.push({
          id: d.id,
          batchId: data.batchId || batchId,
          userId: data.userId || d.id,
          studentName: data.studentName || 'Student',
          studentEmail: data.studentEmail,
          studentPhone: data.studentPhone,
          enrolledAt: data.enrolledAt || new Date().toISOString(),
          expiresAt: data.expiresAt,
          status: 'active',
        });
      }
    });

    if (result.length > 0) {
      (result as any).totalReported = Math.max(totalReported, result.length);
      return result;
    }

    if (rosterFallbackList.length > 0) {
      return rosterFallbackList;
    }
    return [];
  } catch (error) {
    console.warn(`Error fetching enrollments for batch ${batchId}:`, error);
    if (rosterFallbackList.length > 0) return rosterFallbackList;
    return [];
  }
}

/**
 * 7b. High-Performance O(1) Batch Access Direct Key Verifier
 * Checks authorization directly against the individual student's enrollment document
 * with strictly 1 Document Read, supporting 1 to 1,000,000+ students without scanning collections.
 */
export async function verifyStudentBatchAccessDirect(
  batchId: string, 
  studentContact: string
): Promise<{ allowed: boolean; enrollment?: BatchEnrollment }> {
  if (!batchId || !studentContact) return { allowed: false };
  try {
    const cleanKey = cleanKeyForFirestore(studentContact.toLowerCase().trim());
    const enrollmentKey = `${batchId}__${cleanKey}`;
    const enrRef = doc(db, 'batch_enrollments', enrollmentKey);
    const snap = await getDoc(enrRef);
    if (!snap.exists()) return { allowed: false };
    const data = snap.data() as BatchEnrollment;
    if (data.status !== 'active') return { allowed: false };
    if (data.expiresAt && new Date(data.expiresAt) < new Date()) {
      return { allowed: false, enrollment: data };
    }
    return { allowed: true, enrollment: data };
  } catch {
    return { allowed: false };
  }
}

/**
 * 8. Sync Batch Chapters & Lectures to Cloud Firestore:
 * /batches/{batchId}/chapters and /batches/{batchId}/lectures
 */
export async function syncChapterToFirestore(batchId: string, chapter: Chapter): Promise<void> {
  if (!batchId || !chapter?.id) return;
  try {
    const safeChapter: Chapter = chapter.pdfNotes
      ? { ...chapter, pdfNotes: obfuscateBatchPdfNotes(chapter.pdfNotes) }
      : chapter;
    await setDoc(doc(db, 'batches', batchId, 'chapters', chapter.id), sanitizeForFirestore(safeChapter), { merge: true });
    touchBatchCatalogBeacon(batchId).catch(() => {});
  } catch (error) {
    console.warn(`Failed to sync chapter ${chapter.id} for batch ${batchId}:`, error);
  }
}

export async function deleteChapterFromFirestore(batchId: string, chapterId: string): Promise<void> {
  if (!batchId || !chapterId) return;
  try {
    await deleteDoc(doc(db, 'batches', batchId, 'chapters', chapterId));
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'batches', batchId), { updatedAt: nowIso }).catch(() => {});
    touchBatchCatalogBeacon(batchId).catch(() => {});
  } catch (error) {
    console.warn(`Failed to delete chapter ${chapterId} for batch ${batchId}:`, error);
  }
}

export async function deleteChapterCascadeFromFirestore(
  batchId: string,
  chapterIds: string[],
  knownLectureIds: string[] = []
): Promise<void> {
  if (!batchId || (!chapterIds.length && !knownLectureIds.length)) return;
  const chapterIdSet = new Set(chapterIds.filter(Boolean));
  const lectureIdsToDelete = new Set<string>(knownLectureIds.filter(Boolean));

  try {
    // Delete all target chapter docs
    await Promise.all(
      Array.from(chapterIdSet).map((cid) =>
        deleteDoc(doc(db, 'batches', batchId, 'chapters', cid)).catch(() => {})
      )
    );

    // Find and delete any lectures in Firestore belonging to deleted chapters (cleans up orphans too)
    try {
      const lecsSnap = await getDocs(collection(db, 'batches', batchId, 'lectures'));
      lecsSnap.forEach((d) => {
        const chId = String(d.data()?.chapterId || '');
        if (chId && chapterIdSet.has(chId)) {
          lectureIdsToDelete.add(d.id);
        }
      });
    } catch {}

    if (lectureIdsToDelete.size > 0) {
      await Promise.all(
        Array.from(lectureIdsToDelete).map((lid) =>
          deleteDoc(doc(db, 'batches', batchId, 'lectures', lid)).catch(() => {})
        )
      );
    }

    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'batches', batchId), { updatedAt: nowIso }).catch(() => {});
    touchBatchCatalogBeacon(batchId).catch(() => {});
  } catch (error) {
    console.warn(`Failed cascade delete for batch ${batchId}:`, error);
  }
}

export async function syncLectureToFirestore(batchId: string, lecture: Lecture): Promise<void> {
  if (!batchId || !lecture?.id) return;
  const safeThumb =
    typeof lecture.thumbnailUrl === 'string' && lecture.thumbnailUrl.length <= 2000
      ? lecture.thumbnailUrl
      : '/assets/default-course-banner.png';
  const safeLecture: Lecture = {
    ...lecture,
    batchId,
    durationMinutes: Number.isFinite(Number(lecture.durationMinutes))
      ? Math.max(0, Number(lecture.durationMinutes))
      : 45,
    order: Number.isFinite(Number(lecture.order)) ? Math.max(0, Number(lecture.order)) : 1,
    thumbnailUrl: safeThumb,
    pdfNotes: obfuscateBatchPdfNotes(lecture.pdfNotes),
    ...(Array.isArray(lecture.notes) ? { notes: obfuscateBatchPdfNotes(lecture.notes) } : {}),
  };
  try {
    await setDoc(doc(db, 'batches', batchId, 'lectures', lecture.id), sanitizeForFirestore(safeLecture), { merge: true });
    touchBatchCatalogBeacon(batchId).catch(() => {});
  } catch (error) {
    console.warn(`Failed to sync lecture ${lecture.id} for batch ${batchId}:`, error);
    throw error;
  }
}

export async function deleteLectureFromFirestore(batchId: string, lectureId: string): Promise<void> {
  if (!batchId || !lectureId) return;
  try {
    await deleteDoc(doc(db, 'batches', batchId, 'lectures', lectureId));
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'batches', batchId), { updatedAt: nowIso }).catch(() => {});
    touchBatchCatalogBeacon(batchId).catch(() => {});
  } catch (error) {
    console.warn(`Failed to delete lecture ${lectureId} for batch ${batchId}:`, error);
  }
}

export function mapChaptersSnapshot(batchId: string, chaptersSnap: any): Chapter[] {
  const cloudChapters: Chapter[] = [];
  chaptersSnap?.forEach?.((d: any) => {
    const data = d.data();
    cloudChapters.push({
      id: d.id,
      batchId,
      subjectId: data.subjectId || 'sub_math_01',
      title: data.title || 'Chapter',
      description: data.description || '',
      order: Number(data.order) || 1,
      testIds: Array.isArray(data.testIds) ? data.testIds : [],
      parentId: data.parentId || null,
      folderType: data.folderType || 'folder',
      color: data.color || '#0b57d0',
      icon: data.icon || '',
      pdfNotes: Array.isArray(data.pdfNotes) ? data.pdfNotes : [],
      createdAt: data.createdAt || '',
      updatedAt: data.updatedAt || '',
    });
  });
  return cloudChapters;
}

export function mapLecturesSnapshot(batchId: string, lecturesSnap: any): Lecture[] {
  const cloudLectures: Lecture[] = [];
  lecturesSnap?.forEach?.((d: any) => {
    const data = d.data();
    cloudLectures.push({
      id: d.id,
      batchId,
      subjectId: data.subjectId || 'sub_math_01',
      chapterId: data.chapterId || '',
      title: data.title || 'Lecture',
      description: data.description || '',
      durationMinutes: Number(data.durationMinutes) || 45,
      videoSourceType: data.videoSourceType || 'youtube',
      encryptedVideoId: data.encryptedVideoId || '',
      thumbnailUrl: data.thumbnailUrl || '',
      order: Number(data.order) || 1,
      isFreePreview: !!data.isFreePreview,
      pdfNotes: data.pdfNotes || [],
      notes: data.notes || [],
      milestones: data.milestones || [],
      faculty: data.faculty,
      ...(data.sourceLiveClassId ? { sourceLiveClassId: data.sourceLiveClassId } : {}),
      createdAt: data.createdAt || new Date().toISOString(),
    });
  });
  return cloudLectures;
}

/**
 * 9. Fetch curriculum (chapters and lectures) for a specific batch from Cloud Firestore
 */
export async function fetchBatchCurriculumFromFirestore(
  batchId: string,
  guestOnly = false,
  forceRefresh = false
): Promise<{ chapters: Chapter[]; lectures: Lecture[]; fromCloud?: boolean }> {
  if (!batchId) return { chapters: [], lectures: [], fromCloud: false };
  try {
    // Prefer Cloudflare D1 Edge Cache curriculum (avoids Firestore chapters/lectures collection scans)
    // unless our catalog beacon revision proves D1 is older than the latest Firestore edit.
    if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
      const cfCurr = await cfFetchBatchCurriculum(batchId, guestOnly, forceRefresh).catch(() => null);
      if (cfCurr) {
        const cfUpdatedMs = Date.parse(cfCurr.updatedAt || '') || 0;
        const minRevMs = getCachedBatchRevision(batchId);
        const isD1Stale = minRevMs > 0 && (cfUpdatedMs === 0 || cfUpdatedMs < minRevMs - 1000);
        if (!isD1Stale) {
          const cfChaps = (Array.isArray(cfCurr.chapters) ? cfCurr.chapters : []) as Chapter[];
          const cfChapIds = new Set(cfChaps.map((c) => c.id));
          const cfLecs = ((Array.isArray(cfCurr.lectures) ? cfCurr.lectures : []) as Lecture[]).filter(
            (l) => !l.chapterId || l.chapterId === 'root' || cfChapIds.has(l.chapterId)
          );
          return {
            chapters: cfChaps.sort((a, b) => (a.order || 0) - (b.order || 0)),
            lectures: cfLecs.sort((a, b) => (a.order || 0) - (b.order || 0)),
            fromCloud: true,
          };
        }
      }
    }

    const lecturesPromise = guestOnly
      ? getDocs(query(collection(db, 'batches', batchId, 'lectures'), where('isFreePreview', '==', true)))
      : getDocs(collection(db, 'batches', batchId, 'lectures')).catch(() =>
          getDocs(query(collection(db, 'batches', batchId, 'lectures'), where('isFreePreview', '==', true)))
        );

    const [chaptersSnap, lecturesSnap] = await Promise.all([
      getDocs(collection(db, 'batches', batchId, 'chapters')),
      lecturesPromise,
    ]);
    const cloudChapters = mapChaptersSnapshot(batchId, chaptersSnap);
    const rawCloudLectures = mapLecturesSnapshot(batchId, lecturesSnap);

    // Exclude orphaned lectures whose parent folder/chapter was deleted from Firestore
    // (never auto-synthesize zombie folders from orphaned lectures).
    const existingChapterIds = new Set(cloudChapters.map((c) => c.id));
    const cloudLectures = rawCloudLectures.filter(
      (l) => !l.chapterId || l.chapterId === 'root' || existingChapterIds.has(l.chapterId)
    );

    return {
      chapters: cloudChapters.sort((a, b) => (a.order || 0) - (b.order || 0)),
      lectures: cloudLectures.sort((a, b) => (a.order || 0) - (b.order || 0)),
      fromCloud: true,
    };
  } catch (error) {
    console.warn(`Failed to fetch curriculum for batch ${batchId}:`, error);
    return { chapters: [], lectures: [], fromCloud: false };
  }
}

/**
 * 10. Sync Batch Test Card to Cloud Firestore:
 * /batches/{batchId}/tests/{testId}
 */
export async function syncBatchTestToFirestore(batchId: string, testCard: any): Promise<void> {
  const resolvedTestId = testCard?.testId || testCard?.id;
  if (!batchId || !resolvedTestId) return;
  try {
    const testRef = doc(db, 'batches', batchId, 'tests', resolvedTestId);
    const payload = {
      ...testCard,
      testId: resolvedTestId,
      id: testCard?.id || resolvedTestId,
      updatedAt: testCard?.updatedAt || new Date().toISOString(),
    };
    await setDoc(testRef, sanitizeForFirestore(payload), { merge: true });
    touchBatchCatalogBeacon(batchId).catch(() => {});
  } catch (err) {
    console.warn('Failed to sync batch test:', err);
  }
}

export async function deleteBatchTestFromFirestore(
  batchId: string,
  testId: string,
  testTitle?: string,
  additionalIds?: string[]
): Promise<void> {
  if (!batchId) return;
  try {
    const cleanBatchId = batchId.trim();
    const allTargetIds = new Set<string>();
    if (testId) allTargetIds.add(testId);
    if (additionalIds && Array.isArray(additionalIds)) {
      additionalIds.forEach((id) => id && allTargetIds.add(id));
    }

    // 1. Delete by direct ID if provided
    for (const id of allTargetIds) {
      await deleteDoc(doc(db, 'batches', cleanBatchId, 'tests', id)).catch(() => {});
    }

    // 2. Search tests subcollection for any doc matching testId, originalTestId, or testTitle
    const testsCol = collection(db, 'batches', cleanBatchId, 'tests');
    const testsSnap = await getDocs(testsCol).catch(() => null);
    const deletedDocIds: string[] = [];

    if (testsSnap && !testsSnap.empty) {
      for (const tDoc of testsSnap.docs) {
        const data = tDoc.data();
        const matchesId =
          allTargetIds.has(tDoc.id) ||
          (data.testId && allTargetIds.has(data.testId)) ||
          (data.originalTestId && allTargetIds.has(data.originalTestId)) ||
          (data.id && allTargetIds.has(data.id));
        const matchesTitle = testTitle && data.title && data.title.trim().toLowerCase() === testTitle.trim().toLowerCase();

        if (matchesId || matchesTitle) {
          deletedDocIds.push(tDoc.id);
          if (data.testId) deletedDocIds.push(data.testId);
          allTargetIds.add(tDoc.id);
          if (data.testId) allTargetIds.add(data.testId);
          await deleteDoc(doc(db, 'batches', cleanBatchId, 'tests', tDoc.id)).catch(() => {});
        }
      }
    }

    // 3. Remove all deletedDocIds from all chapters of this batch in Firestore
    const allIdsToRemove = new Set<string>([...deletedDocIds, ...allTargetIds]);
    const chapsCol = collection(db, 'batches', cleanBatchId, 'chapters');
    const chapsSnap = await getDocs(chapsCol).catch(() => null);
    if (chapsSnap && !chapsSnap.empty) {
      for (const cDoc of chapsSnap.docs) {
        const cData = cDoc.data();
        if (Array.isArray(cData.testIds) && cData.testIds.some((id: string) => allIdsToRemove.has(id))) {
          const nextTestIds = cData.testIds.filter((id: string) => !allIdsToRemove.has(id));
          await updateDoc(doc(db, 'batches', cleanBatchId, 'chapters', cDoc.id), {
            testIds: nextTestIds,
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      }
    }

    // 4. Also remove from catalog manifest if present
    const manifestRef = doc(db, 'batches', cleanBatchId, 'catalog', 'manifest');
    const manifestSnap = await getDoc(manifestRef).catch(() => null);
    if (manifestSnap && manifestSnap.exists()) {
      const data = manifestSnap.data();
      if (Array.isArray(data.tests)) {
        const filtered = data.tests.filter((t: any) => {
          const matchesId = allIdsToRemove.has(t.id) || allIdsToRemove.has(t.testId) || allIdsToRemove.has(t.originalTestId);
          const matchesTitle = testTitle && t.title && t.title.trim().toLowerCase() === testTitle.trim().toLowerCase();
          return !(matchesId || matchesTitle);
        });
        await setDoc(
          manifestRef,
          {
            tests: filtered,
            totalTests: filtered.length,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      }
    }

    // 4b. Purge deleted test cards & payloads from Cloudflare D1 + Edge Cache BEFORE triggering beacon
    if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
      const wsId = getActiveAppInstituteIdOrPrimary();
      await Promise.all(
        Array.from(allIdsToRemove).map((id) =>
          cfDeleteCatalogTest(id, cleanBatchId, wsId).catch(() => false)
        )
      );
    }

    // 5. Invalidate cached vault manifests to prevent stale cache resurrection
    try {
      secureStorage.removeItem(`batch_${cleanBatchId}_manifest`);
      for (const id of allIdsToRemove) {
        secureStorage.removeItem(`batch_${cleanBatchId}_test_${id}`);
      }
    } catch {}

    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'batches', cleanBatchId), { updatedAt: nowIso }).catch(() => {});
    touchBatchCatalogBeacon(cleanBatchId).catch(() => {});
  } catch (error) {
    console.warn(`Failed to delete test ${testId} for batch ${batchId}:`, error);
  }
}

/**
 * 11. Fetch All Tests authored for a specific batch from Cloud Firestore
 */
export function mapBatchTestsSnapshot(batchId: string, snap: any): any[] {
  const list: any[] = [];
  snap?.forEach?.((d: any) => {
    const data = d.data();
    const tid = data.testId || d.id;
    const dur = Number(data.timeLimitMinutes) || Number(data.durationMinutes) || Number(data.time) || 60;
    list.push({
      id: tid,
      testId: tid,
      batchId,
      chapterId: data.chapterId || data.folderId || null,
      title: data.title || 'Batch Assessment Test',
      topic: data.topic || 'Curriculum Practice',
      questionCount: Number(data.questionCount) || 30,
      timeLimitMinutes: dur,
      time: dur,
      durationMinutes: dur,
      difficulty: data.difficulty || 'medium',
      passingScorePercentage: Number(data.passingScorePercentage) || 40,
      catalogChunkId: data.catalogChunkId || 'chunk_1',
      chunkEstimatedBytes: Number(data.chunkEstimatedBytes) || 1024,
      publishedAt: data.publishedAt || new Date().toISOString(),
      ...(Array.isArray(data.questions) && data.questions.length > 0 ? { questions: data.questions } : {}),
    });
  });
  return list;
}

export async function fetchBatchTestsFromFirestore(batchId: string, forceRefresh = false): Promise<any[]> {
  if (!batchId) return [];
  try {
    // Prefer Cloudflare D1 Edge Cache manifest (avoids Firestore collection scan)
    if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
      const cfManifest = await cfFetchBatchManifest(batchId, forceRefresh).catch(() => null);
      if (cfManifest && Array.isArray(cfManifest.tests)) {
        return cfManifest.tests
          .map((t: any) => {
            const tid = t.testId || t.id;
            if (!tid) return null;
            const dur = Number(t.timeLimitMinutes) || Number(t.durationMinutes) || Number(t.time) || 60;
            return {
              ...t,
              id: tid,
              testId: tid,
              batchId,
              chapterId: t.chapterId || t.folderId || null,
              timeLimitMinutes: dur,
              time: dur,
              durationMinutes: dur,
            };
          })
          .filter((t: any) => t && !isDeprecatedTest(t));
      }
    }

    const snap = await getDocs(collection(db, 'batches', batchId, 'tests'));
    const list = mapBatchTestsSnapshot(batchId, snap);

    // If subcollection is empty, check manifest catalog fallback
    if (list.length === 0) {
      try {
        const manifestSnap = await getDoc(doc(db, 'batches', batchId, 'catalog', 'manifest'));
        if (manifestSnap && manifestSnap.exists()) {
          const mData = manifestSnap.data();
          if (Array.isArray(mData?.tests)) {
            mData.tests.forEach((t: any) => {
              const tid = t.testId || t.id;
              if (tid) {
                const dur = Number(t.timeLimitMinutes) || Number(t.durationMinutes) || Number(t.time) || 60;
                list.push({
                  ...t,
                  id: tid,
                  testId: tid,
                  batchId,
                  chapterId: t.chapterId || t.folderId || null,
                  timeLimitMinutes: dur,
                  time: dur,
                  durationMinutes: dur,
                });
              }
            });
          }
        }
      } catch {}
    }

    return list.filter((t) => !isDeprecatedTest(t));
  } catch (err) {
    console.warn(`Failed to fetch tests for batch ${batchId}:`, err);
    return [];
  }
}

export async function syncBatchCurriculumToFirestore(
  batchId: string,
  chapters: Chapter[],
  lectures: Lecture[]
): Promise<void> {
  if (!batchId) return;
  try {
    // Sync chapters
    for (const chap of chapters.filter((c) => c.batchId === batchId)) {
      await syncChapterToFirestore(batchId, chap);
    }
    // Sync lectures
    for (const lec of lectures.filter((l) => l.batchId === batchId)) {
      await syncLectureToFirestore(batchId, lec);
    }
    if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
      await cfSaveBatchCurriculum(batchId, {
        chapters: chapters.filter((c) => c.batchId === batchId),
        lectures: lectures.filter((l) => l.batchId === batchId),
      }).catch(() => {});
    }
  } catch (error) {
    console.warn(`Failed to sync curriculum for batch ${batchId}:`, error);
  }
}
