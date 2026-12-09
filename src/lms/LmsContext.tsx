import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import type { User, Batch, Subject, Chapter, Lecture, WatchProgress, Announcement, PersonalNote, BatchEnrollment, BatchTestCard, PdfNote, SecuritySettingsConfig, StudentFeatureAccessConfig, LiveClassSession } from './types';
import { DEFAULT_STUDENT_FEATURE_ACCESS } from './types';
import {
  INITIAL_USER,
  INITIAL_BATCHES,
  INITIAL_SUBJECTS,
  INITIAL_CHAPTERS,
  INITIAL_LECTURES,
  INITIAL_ANNOUNCEMENTS,
  INITIAL_STUDENTS,
  INITIAL_ENROLLMENTS,
  INITIAL_BATCH_TESTS,
} from './initialData';
import { enableContentSecurityDeterrence, obfuscateVideoKey, obfuscateBatchPdfNotes, initConsoleSecurityNotice } from './security';
import { getLiveApiBaseUrl, getLiveWsUrl } from './liveApiConfig';
import { secureStorage } from '../lib/secureStorage';
import { isOfflineLocalOnlyMode } from '../lib/storage';
import { auth, db, getCachedFullTest, sanitizeForFirestore } from '../lib/firebase';
import { dismissNotificationId, NOTIFICATIONS_EVENT } from '../lib/notifications';
import { isMasterUser, publishTestToBatchCatalog, isDeprecatedTest, DEPRECATED_TEST_IDS } from '../lib/masterAccount';
import {
  getActiveWorkspaceForUser,
  PRIMARY_WORKSPACE_ID,
  getActiveAppInstituteIdOrPrimary,
  belongsToInstitute,
  APP_INSTITUTE_CHANGED_EVENT,
} from '../lib/masterWorkspace';
import { hydrateQuestionsForTest } from '../lib/questionCatalogService';
import { getTestDurationMinutes } from '../utils/testFormatConverter';
import { isFeatureEnabled } from '../config/featureSwitches';
import {
  isCloudflareApiConfigured,
  cfFetchAnnouncements,
  cfSaveAnnouncements,
  cfFetchPublicBootstrap,
  cfSavePublicBootstrap,
  cfPublishCatalogTest,
  cfSaveBatchCurriculum,
  invalidateLocalCurriculumCache,
  type AnnouncementManifestRecord,
} from '../lib/cloudflareApiClient';
import {
  addAnnouncementToBuckets,
  deleteAnnouncementInBuckets,
  estimateBucketDocBytes,
  fetchManifestFromRemote,
  getCachedAnnouncementManifest,
  hydrateFromCachedBuckets,
  loadNextOlderBucket,
  migrateBucketsToRemote,
  splitAnnouncementsIntoBuckets,
  syncLatestBucketFromManifest,
  updateAnnouncementInBuckets,
  BUCKET_MAX_BYTES,
} from '../lib/announcementBuckets';
import { listenerManager } from '../lib/listenerManager';
import { triggerAdminPushBroadcast, triggerAdminPushRetract } from '../lib/pushNotificationBridge';
import { DEFAULT_HIGH_RES_BANNER } from '../components/lms/batches/BatchThumbnailPicker';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, collection, onSnapshot, arrayUnion, query, where } from 'firebase/firestore';
import {
  syncBatchToFirestore,
  deleteBatchFromFirestore,
  fetchBatchesFromFirestore,
  touchBatchCatalogBeacon,
  enrollStudentInFirestore,
  revokeStudentInFirestore,
  fetchStudentEnrollmentsFromFirestore,
  fetchAllEnrollmentsFromFirestore,
  fetchBatchEnrollmentsFromFirestore,
  syncChapterToFirestore,
  deleteChapterFromFirestore,
  deleteChapterCascadeFromFirestore,
  syncLectureToFirestore,
  deleteLectureFromFirestore,
  fetchBatchCurriculumFromFirestore,
  mapChaptersSnapshot,
  mapLecturesSnapshot,
  mapBatchTestsSnapshot,
  cleanKeyForFirestore,
  syncBatchTestToFirestore,
  deleteBatchTestFromFirestore,
  fetchBatchTestsFromFirestore,
  getCachedBatchCatalogBeacon,
  setCachedBatchCatalogBeacon,
  getCachedBatchRevision,
  setCachedBatchRevision,
} from '../lib/batchCloudSync';
import { getBatchScopedTestId, getSourceTestId } from '../utils/testIdentity';


export type ThemeMode = 'light' | 'dark';

export const FACULTY_DEFAULT_AVATAR = '/assets/default-profile.svg';

export const getFacultyAvatarUrl = (rawUrl?: string): string => {
  if (!rawUrl || rawUrl.includes('unsplash.com')) {
    return FACULTY_DEFAULT_AVATAR;
  }
  return rawUrl;
};

interface AppContextType {
  user: User;
  setUser: React.Dispatch<React.SetStateAction<User>>;
  toggleRole: () => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  batches: Batch[];
  addBatch: (batch: Omit<Batch, 'id' | 'enrolledStudentsCount' | 'rating'>) => void;
  updateBatch: (id: string, updated: Partial<Batch>) => void;
  deleteBatch: (id: string) => void;
  subjects: Subject[];
  addSubject: (subject: Omit<Subject, 'id'>) => void;
  chapters: Chapter[];
  addChapter: (chapter: Omit<Chapter, 'id'>) => void;
  updateChapter: (id: string, updated: Partial<Chapter>) => void;
  deleteChapter: (id: string) => void;
  addFolder: (folderData: { batchId: string; title: string; parentId?: string | null; subjectId?: string; color?: string; description?: string }) => Chapter;
  addPdfNoteToChapter: (chapterId: string, note: Omit<PdfNote, 'id'>) => void;
  deletePdfNoteFromChapter: (chapterId: string, noteId: string) => void;
  toggleTestInChapter: (chapterId: string, testId: string, testData?: any) => void;
  getBreadcrumbs: (chapterId: string | null, batchId: string) => Array<{ id: string | null; title: string }>;
  getSubfolders: (batchId: string, parentId?: string | null) => Chapter[];
  lectures: Lecture[];
  addLecture: (lecture: Omit<Lecture, 'id' | 'createdAt'>) => void;
  updateLecture: (id: string, updated: Partial<Lecture>) => void;
  deleteLecture: (id: string) => void;
  watchProgress: Record<string, WatchProgress>;
  updateWatchProgress: (lectureId: string, currentSeconds: number, totalSeconds: number) => void;
  announcements: Announcement[];
  addAnnouncement: (announcement: Omit<Announcement, 'id'>) => void;
  updateAnnouncement: (id: string, updated: Partial<Announcement>) => void;
  deleteAnnouncement: (id: string) => void;
  hasMoreAnnouncementBuckets: boolean;
  isLoadingMoreAnnouncements: boolean;
  loadOlderAnnouncements: () => Promise<void>;
  personalNotes: PersonalNote[];
  addPersonalNote: (note: Omit<PersonalNote, 'id' | 'createdAt'>) => void;
  deletePersonalNote: (id: string) => void;
  activeBatchId: string | null;
  setActiveBatchId: (id: string | null) => void;
  isBatchesHydrating: boolean;
  refreshCloudContent: () => Promise<void>;
  activeLectureId: string | null;
  setActiveLectureId: (id: string | null) => void;
  securityToast: string | null;
  showSecurityToast: (msg: string) => void;
  isEnrolled: (batchId: string) => boolean;
  enrollInBatch: (batchId: string) => void;
  enrollAsGuest: (batchId: string) => { success: boolean; message: string };
  isGuestAllowedForBatch: (batchId: string) => boolean;
  toggleBatchGuestAccess: (batchId: string) => Promise<void>;
  toggleBatchPrivateRosterOnly: (batchId: string) => Promise<void>;
  globalGuestAccessMode: 'specific_batches' | 'all_batches' | 'none';
  setGlobalGuestAccessMode: (mode: 'specific_batches' | 'all_batches' | 'none') => void;
  students: { id: string; name: string; email?: string; phone?: string }[];
  enrollments: BatchEnrollment[];
  batchTests: BatchTestCard[];
  enrollStudentByContact: (params: { contact: string; batchId: string; name?: string; validityDays?: number }) => { success: boolean; message: string };
  revokeStudentEnrollment: (userId: string, batchId: string) => void;
  getEnrollmentsForBatch: (batchId: string) => BatchEnrollment[];
  loadRosterForBatch: (batchId: string, forceRefresh?: boolean) => Promise<void>;
  loadCurriculumForBatch: (batchId: string, forceRefresh?: boolean) => Promise<void>;
  applyBatchCurriculumSnapshot: (batchId: string, kind: 'chapters' | 'lectures' | 'tests', snap: any) => void;
  searchStudents: (query: string) => { id: string; name: string; email?: string; phone?: string }[];
  addTestToBatchCatalog: (params: {
    testId?: string;
    batchId: string;
    chapterId?: string | null;
    title: string;
    topic: string;
    difficulty: 'easy' | 'medium' | 'hard' | 'adaptive';
    timeLimitMinutes: number;
    questionCount: number;
    passingScorePercentage?: number;
    questions?: any[];
  }) => { success: boolean; message: string };
  deleteBatchTest: (batchId: string, testId: string, testTitle?: string) => void;
  getTestsForBatch: (batchId: string) => BatchTestCard[];
  securitySettings: SecuritySettingsConfig;
  updateSecuritySettings: (newSettings: Partial<SecuritySettingsConfig>) => void;
  studentFeatureAccess: StudentFeatureAccessConfig;
  updateStudentFeatureAccess: (newSettings: Partial<StudentFeatureAccessConfig>) => void;
  // Live Classes (Local Server + YouTube Chat Sync)
  liveClasses: LiveClassSession[];
  activeLiveClassId: string | null;
  setActiveLiveClassId: (id: string | null) => void;
  isLiveClassMinimized: boolean;
  setIsLiveClassMinimized: (minimized: boolean) => void;
  lastLiveExpandAtRef: React.MutableRefObject<number>;
  startLiveClass: (params: {
    title: string;
    description: string;
    youtubeUrl: string;
    batchIds: string[];
    instructorName: string;
    autoSaveAsLecture?: boolean;
    targetChapterIds?: Record<string, string>;
  }) => Promise<{ success: boolean; liveClass?: LiveClassSession; error?: string }>;
  stopLiveClass: (liveClassId: string) => Promise<boolean>;
  refreshLiveClasses: (force?: boolean, bypassEdge?: boolean) => Promise<LiveClassSession[]>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const STORAGE_KEYS = {
  USER: 'elevatelabs_user_v2',
  THEME: 'elevatelabs_theme_v2',
  BATCHES: 'elevatelabs_batches_v2',
  SUBJECTS: 'elevatelabs_subjects_v2',
  CHAPTERS: 'elevatelabs_chapters_v2',
  LECTURES: 'elevatelabs_lectures_v2',
  PROGRESS: 'elevatelabs_progress_v2',
  ANNOUNCEMENTS: 'elevatelabs_announcements_v2',
  NOTES: 'elevatelabs_notes_v2',
  STUDENTS: 'elevatelabs_students_v2',
  ENROLLMENTS: 'elevatelabs_enrollments_v2',
  BATCH_TESTS: 'elevatelabs_batch_tests_v2',
  GUEST_ACCESS_MODE: 'elevatelabs_guest_access_mode_v2',
  SECURITY_SETTINGS: 'elevatelabs_security_settings_v2',
  STUDENT_FEATURE_ACCESS: 'elevatelabs_student_feature_access_v2',
  DELETED_ANNOUNCEMENTS: 'elevatelabs_deleted_announcements_v2',
};

export function hasArrayChanged<T>(
  prev: T[],
  next: T[],
  sigFn: (item: T) => string
): boolean {
  if (prev === next) return false;
  if (!Array.isArray(prev) || !Array.isArray(next)) return true;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i++) {
    if (sigFn(prev[i]) !== sigFn(next[i])) return true;
  }
  return false;
}

export function checkPaidStudentWarmBootEnrollment(
  batchId: string,
  fbUser: { uid?: string; email?: string | null; phoneNumber?: string | null } | null | undefined,
  cachedUser: { id?: string; email?: string; phone?: string; role?: string; enrolledBatchIds?: string[] } | null | undefined,
  enrollments: BatchEnrollment[],
  verifiedCloudBatchIds: Set<string>
): boolean {
  if (!batchId) return false;
  if (verifiedCloudBatchIds.has(batchId)) return true;

  const isGuestCached =
    !cachedUser ||
    cachedUser.id === 'user_guest_local' ||
    cachedUser.role === 'guest';

  // During warm boot while Firebase Auth is still initializing (fbUser == null),
  // trust the cached signed-in student profile's enrolledBatchIds if non-guest.
  if (!fbUser && !isGuestCached && Array.isArray(cachedUser?.enrolledBatchIds)) {
    if (cachedUser.enrolledBatchIds.includes(batchId)) return true;
  }

  const identity = fbUser || (!isGuestCached ? cachedUser : null);
  if (!identity) return false;

  const uEmail = (identity.email || '').toLowerCase().trim();
  const uPhone = (('phoneNumber' in identity ? identity.phoneNumber : identity.phone) || '').trim();
  const uUid = 'uid' in identity ? identity.uid : identity.id;

  return enrollments.some(
    (e) =>
      e.batchId === batchId &&
      e.status === 'active' &&
      !String(e.id || '').startsWith('enr_guest_') &&
      ((uEmail && e.studentEmail && e.studentEmail.toLowerCase().trim() === uEmail) ||
        (uPhone && e.studentPhone && e.studentPhone.trim() === uPhone) ||
        (uUid && e.userId === uUid))
  );
}

export function getLocalDeletedAnnouncementIds(): Set<string> {
  try {
    const raw = secureStorage.getItem(STORAGE_KEYS.DELETED_ANNOUNCEMENTS);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.map(String).filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

export function addLocalDeletedAnnouncementId(id: string): void {
  if (!id) return;
  try {
    const set = getLocalDeletedAnnouncementIds();
    set.add(String(id));
    const arr = Array.from(set).slice(-500);
    secureStorage.setItem(STORAGE_KEYS.DELETED_ANNOUNCEMENTS, JSON.stringify(arr));
  } catch {}
}

function isWelcomeAnnouncementItem(a: any): boolean {
  if (!a) return false;
  const id = String(a.id || '');
  const title = String(a.title || '').toLowerCase();
  return (
    id === 'ann_welcome_1' ||
    id === 'ann_test_1' ||
    title.includes('testing environment active') ||
    /welcome to (act )?elevate/.test(title)
  );
}

function normalizeAndDeduplicateAnnouncements(
  list: Announcement[],
  deletedIds?: Set<string>
): Announcement[] {
  const map = new Map<string, Announcement>();
  let hasWelcome = false;
  for (const raw of list) {
    if (!raw || !raw.id) continue;
    const rawId = String(raw.id);
    if (deletedIds?.has(rawId)) continue;
    if (isWelcomeAnnouncementItem(raw)) {
      if (deletedIds?.has('ann_welcome_1') || deletedIds?.has('ann_test_1')) continue;
      if (hasWelcome) continue;
      hasWelcome = true;
      const canonical =
        rawId === 'ann_test_1' || String(raw.title || '').includes('Testing Environment Active')
          ? INITIAL_ANNOUNCEMENTS[0]
          : { ...raw, id: 'ann_welcome_1' };
      map.set('ann_welcome_1', canonical);
      continue;
    }
    if (!map.has(rawId)) {
      map.set(rawId, raw);
    }
  }
  return Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeAppInstituteId, setActiveAppInstituteId] = useState<string>(
    () => getActiveAppInstituteIdOrPrimary()
  );

  useEffect(() => {
    const syncAppInst = () => {
      setActiveAppInstituteId(getActiveAppInstituteIdOrPrimary());
    };
    window.addEventListener(APP_INSTITUTE_CHANGED_EVENT, syncAppInst);
    return () => window.removeEventListener(APP_INSTITUTE_CHANGED_EVENT, syncAppInst);
  }, []);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.THEME);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  const [user, setUser] = useState<User>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.USER);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          return {
            ...INITIAL_USER,
            id: typeof parsed.id === 'string' ? parsed.id : INITIAL_USER.id,
            name: typeof parsed.name === 'string' ? parsed.name : INITIAL_USER.name,
            email: typeof parsed.email === 'string' ? parsed.email : INITIAL_USER.email,
            phone: typeof parsed.phone === 'string' ? parsed.phone : INITIAL_USER.phone,
            role: 'student',
            enrolledBatchIds: [],
          };
        }
      }
    } catch {}
    return INITIAL_USER;
  });

  const [batches, setBatches] = useState<Batch[]>(() => {
    try {
      const saved =
        secureStorage.getItem(STORAGE_KEYS.BATCHES) ||
        secureStorage.getItem('elevatelabs_cloud_batches_cache') ||
        secureStorage.getItem('math_mock_batches_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.map((b: Batch) => ({
            ...b,
            instructor: {
              ...b.instructor,
              avatarUrl: getFacultyAvatarUrl(b.instructor?.avatarUrl),
            },
          }));
        }
      }
    } catch {}
    return isOfflineLocalOnlyMode() ? INITIAL_BATCHES : [];
  });
  const [isBatchesHydrating, setIsBatchesHydrating] = useState<boolean>(() => batches.length === 0);

  const [subjects, setSubjects] = useState<Subject[]>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.SUBJECTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return INITIAL_SUBJECTS;
  });

  const [chapters, setChapters] = useState<Chapter[]>(() => {
    let parsed: Chapter[] = isOfflineLocalOnlyMode() ? INITIAL_CHAPTERS : [];
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.CHAPTERS);
      if (saved) {
        const raw = JSON.parse(saved);
        if (Array.isArray(raw)) parsed = raw;
      }
    } catch {}
    return parsed.map((c) => ({
      ...c,
      testIds: Array.isArray(c.testIds) ? c.testIds.filter((id) => !DEPRECATED_TEST_IDS.has(id) && !id.includes('mix_test') && !id.includes('imported-1789747440687')) : [],
    }));
  });

  const [lectures, setLectures] = useState<Lecture[]>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.LECTURES);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return isOfflineLocalOnlyMode() ? INITIAL_LECTURES : [];
  });

  const [watchProgress, setWatchProgress] = useState<Record<string, WatchProgress>>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.PROGRESS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });

  const [announcements, setAnnouncements] = useState<Announcement[]>(() => {
    try {
      const deletedSet = getLocalDeletedAnnouncementIds();
      const saved = secureStorage.getItem(STORAGE_KEYS.ANNOUNCEMENTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const deduped = normalizeAndDeduplicateAnnouncements(parsed, deletedSet);
          if (deduped.length === 0) return INITIAL_ANNOUNCEMENTS.filter((a) => !deletedSet.has(String(a.id)));
          return deduped;
        }
      }
    } catch {}
    const deletedSet = getLocalDeletedAnnouncementIds();
    return INITIAL_ANNOUNCEMENTS.filter((a) => a?.id && !deletedSet.has(String(a.id)));
  });

  const [announcementManifest, setAnnouncementManifest] = useState<AnnouncementManifestRecord | null>(null);
  const loadedBucketIdsRef = useRef<Set<string>>(new Set());
  const [isLoadingMoreAnnouncements, setIsLoadingMoreAnnouncements] = useState(false);
  const [hasMoreAnnouncementBuckets, setHasMoreAnnouncementBuckets] = useState(false);

  // Instant offline/cache-first IndexedDB hydration for bucketed announcements
  useEffect(() => {
    let cancelled = false;
    getCachedAnnouncementManifest()
      .then(async (cachedManifest) => {
        if (cancelled || !cachedManifest || !Array.isArray(cachedManifest.buckets) || cachedManifest.buckets.length === 0) {
          return;
        }
        setAnnouncementManifest(cachedManifest);
        const { items, loadedBucketIds } = await hydrateFromCachedBuckets(cachedManifest);
        if (cancelled) return;
        loadedBucketIds.forEach((id) => loadedBucketIdsRef.current.add(id));
        setHasMoreAnnouncementBuckets(
          cachedManifest.buckets.some((b) => !loadedBucketIdsRef.current.has(b.id))
        );
        if (items.length > 0) {
          const deletedSet = new Set([
            ...(cachedManifest.deletedIds || []).map(String),
            ...getLocalDeletedAnnouncementIds(),
          ]);
          setAnnouncements((prev) =>
            normalizeAndDeduplicateAnnouncements([...items, ...prev], deletedSet)
          );
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const [personalNotes, setPersonalNotes] = useState<PersonalNote[]>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.NOTES);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [
      {
        id: 'note_init_1',
        lectureId: 'lec_testing_01',
        seconds: 95,
        text: 'Key visual demonstration begins here. Great concept clarity!',
        createdAt: 'Today, 11:45 AM',
      },
    ];
  });

  const [students, setStudents] = useState<{ id: string; name: string; email?: string; phone?: string }[]>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.STUDENTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return INITIAL_STUDENTS;
  });

  const [enrollments, setEnrollments] = useState<BatchEnrollment[]>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.ENROLLMENTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return INITIAL_ENROLLMENTS;
  });

  const [batchTests, setBatchTests] = useState<BatchTestCard[]>(() => {
    let cleanList: BatchTestCard[] = [];
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.BATCH_TESTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          cleanList = parsed.filter((t) => !isDeprecatedTest(t));
        }
      }
    } catch {}
    if (cleanList.length === 0) {
      cleanList = INITIAL_BATCH_TESTS.filter((t) => !isDeprecatedTest(t));
    }
    return cleanList;
  });

  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [activeLectureId, setActiveLectureIdState] = useState<string | null>(null);
  const [securityToast, setSecurityToast] = useState<string | null>(null);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Live state refs so debounced async callbacks (like loadCurriculumForBatch and D1 sync)
  // never evaluate against stale mount-time closures.
  const userRef = useRef(user);
  const batchesRef = useRef(batches);
  const chaptersRef = useRef(chapters);
  const lecturesRef = useRef(lectures);
  userRef.current = user;
  batchesRef.current = batches;
  chaptersRef.current = chapters;
  lecturesRef.current = lectures;

  const isEnrolledRef = useRef<(batchId: string) => boolean>(() => false);
  const verifiedCloudBatchIdsRef = useRef<Set<string>>(new Set());
  const activeBatchIdRef = useRef<string | null>(activeBatchId);
  activeBatchIdRef.current = activeBatchId;
  const loadCurriculumForBatchRef = useRef<((batchId: string, forceRefresh?: boolean) => Promise<void>) | null>(null);
  const isGuestAllowedRef = useRef<(batchId: string) => boolean>(() => false);
  const d1SyncTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const d1HealedBatchesRef = useRef<Set<string>>(new Set());
  const masterSnapshotsLoadedRef = useRef<Set<string>>(new Set());

  const scheduleD1CurriculumSync = useCallback((batchId: string, delayMs = 650) => {
    if (!batchId) return;
    if (!isMasterUser(auth.currentUser)) return;
    if (!isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') || !isCloudflareApiConfigured()) return;

    const existing = d1SyncTimersRef.current.get(batchId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      d1SyncTimersRef.current.delete(batchId);
      const targetBatch = batchesRef.current.find((b) => b.id === batchId);
      const batchChapters = chaptersRef.current.filter((c) => c.batchId === batchId);
      const batchChapterIds = new Set(batchChapters.map((c) => c.id));
      const batchLectures = lecturesRef.current.filter(
        (l) =>
          l.batchId === batchId &&
          (!l.chapterId || l.chapterId === 'root' || batchChapterIds.has(l.chapterId))
      );
      cfSaveBatchCurriculum(batchId, {
        workspaceId: targetBatch?.workspaceId || 'ws_primary',
        chapters: batchChapters,
        lectures: batchLectures,
        curriculumRevision: Date.now(),
      }).catch(() => {});
    }, delayMs);

    d1SyncTimersRef.current.set(batchId, timer);
  }, []);

  const [securitySettings, setSecuritySettings] = useState<SecuritySettingsConfig>(() => {
    const saved = secureStorage.getItem(STORAGE_KEYS.SECURITY_SETTINGS);
    if (saved) {
      try {
        return {
          enableDrmScreenProtection: true,
          enableDynamicWatermark: true,
          enableExamAnswerMasking: true,
          enableDevToolsDeterrence: true,
          enableStorageEncryption: true,
          enableTestShareButton: false,
          ...JSON.parse(saved),
        };
      } catch {}
    }
    return {
      enableDrmScreenProtection: true,
      enableDynamicWatermark: true,
      enableExamAnswerMasking: true,
      enableDevToolsDeterrence: true,
      enableStorageEncryption: true,
      enableTestShareButton: false,
    };
  });

  const updateSecuritySettings = useCallback((newSettings: Partial<SecuritySettingsConfig>) => {
    setSecuritySettings((prev) => {
      const next = { ...prev, ...newSettings };
      try {
        secureStorage.setItem(STORAGE_KEYS.SECURITY_SETTINGS, JSON.stringify(next));
      } catch {}
      setDoc(doc(db, 'master_catalog', 'lms_security_config'), next, { merge: true }).catch(() => {});
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ securityConfig: next }).catch(() => {});
      }
      return next;
    });
    showSecurityToast('Security policy updated');
  }, []);

  const [studentFeatureAccess, setStudentFeatureAccess] = useState<StudentFeatureAccessConfig>(() => {
    try {
      const saved = secureStorage.getItem(STORAGE_KEYS.STUDENT_FEATURE_ACCESS);
      if (saved) {
        return {
          ...DEFAULT_STUDENT_FEATURE_ACCESS,
          ...JSON.parse(saved),
        };
      }
    } catch {}
    return DEFAULT_STUDENT_FEATURE_ACCESS;
  });

  const updateStudentFeatureAccess = useCallback((newSettings: Partial<StudentFeatureAccessConfig>) => {
    setStudentFeatureAccess((prev) => {
      const next: StudentFeatureAccessConfig = {
        ...prev,
        ...newSettings,
        updatedAt: new Date().toISOString(),
      };
      try {
        secureStorage.setItem(STORAGE_KEYS.STUDENT_FEATURE_ACCESS, JSON.stringify(next));
      } catch {}
      setDoc(doc(db, 'master_catalog', 'student_feature_access'), next, { merge: true }).catch(() => {});
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ studentFeatureAccess: next as unknown as Record<string, unknown> }).catch(() => {});
      }
      return next;
    });
    showSecurityToast('Student module access updated');
  }, []);

  // 1. Initial Load: Fetch all active published batches and global guest access policy from Cloud Firestore
  useEffect(() => {
    // Inject legal and compliance notice into DevTools console (DPDP Act 2023 & IT Act 2000)
    initConsoleSecurityNotice();
    // Seamless automatic migration of legacy plaintext storage keys to encrypted cipher format
    secureStorage.migrateLegacyKeys(Object.values(STORAGE_KEYS));

    fetchBatchesFromFirestore()
      .then((cloudBatches) => {
        if (cloudBatches && cloudBatches.length > 0) {
          setBatches((prev) => {
            const isFallbackOnly = cloudBatches.length === 1 && cloudBatches[0].id === 'batch_testing_01';
            const hasCustomLocal = prev.some((b) => b.id !== 'batch_testing_01');
            if (isFallbackOnly && hasCustomLocal) return prev;
            try {
              secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(cloudBatches));
            } catch {}
            return cloudBatches;
          });
        }
      })
      .finally(() => {
        setIsBatchesHydrating(false);
      });

    const useCfBootstrap = isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured();
    const attachFirestoreBootListeners = !useCfBootstrap || isMasterUser(auth.currentUser);

    if (useCfBootstrap) {
      cfFetchPublicBootstrap()
        .then(async (boot) => {
          if (!boot) return;
          if (boot.announcementsManifest && Array.isArray(boot.announcementsManifest.buckets) && boot.announcementsManifest.buckets.length > 0) {
            const manifest = boot.announcementsManifest;
            setAnnouncementManifest(manifest);
            (manifest.deletedIds || []).forEach((d) => {
              if (d) addLocalDeletedAnnouncementId(String(d));
            });
            const deletedSet = new Set([
              ...(manifest.deletedIds || []).map(String),
              ...getLocalDeletedAnnouncementIds(),
            ]);
            const synced = await syncLatestBucketFromManifest(manifest, boot.latestAnnouncementBucket);
            synced.loadedBucketIds.forEach((id) => loadedBucketIdsRef.current.add(id));
            setHasMoreAnnouncementBuckets(
              manifest.buckets.some((b) => !loadedBucketIdsRef.current.has(b.id))
            );
            setAnnouncements((prev) => {
              const map = new Map<string, Announcement>();
              synced.items.forEach((item: Announcement) => {
                if (item?.id && !deletedSet.has(String(item.id))) {
                  map.set(String(item.id), item);
                }
              });
              const now = Date.now();
              prev.forEach((item) => {
                if (!item?.id || map.has(String(item.id)) || deletedSet.has(String(item.id))) return;
                const itemId = String(item.id);
                const isActiveLiveAnn =
                  itemId.startsWith('live_ann_') &&
                  liveClassesRef.current.some((lc) => `live_ann_${lc.id}` === itemId);
                const isFreshDraft = typeof item.createdAt === 'number' && now - item.createdAt < 45000;
                if (isActiveLiveAnn || isFreshDraft) {
                  map.set(itemId, item);
                }
              });
              return normalizeAndDeduplicateAnnouncements(Array.from(map.values()), deletedSet);
            });
          } else if (boot.announcements && Array.isArray(boot.announcements.list)) {
            const deletedSet = new Set([
              ...(boot.announcements.deletedIds || []).map(String),
              ...getLocalDeletedAnnouncementIds(),
            ]);
            (boot.announcements.deletedIds || []).forEach((d) => {
              if (d) addLocalDeletedAnnouncementId(String(d));
            });
            setAnnouncements((prev) => {
              const map = new Map<string, Announcement>();
              boot.announcements.list.forEach((item: Announcement) => {
                if (item?.id && !deletedSet.has(String(item.id))) {
                  map.set(String(item.id), item);
                }
              });
              const now = Date.now();
              prev.forEach((item) => {
                if (!item?.id || map.has(String(item.id)) || deletedSet.has(String(item.id))) return;
                const itemId = String(item.id);
                const isActiveLiveAnn =
                  itemId.startsWith('live_ann_') &&
                  liveClassesRef.current.some((lc) => `live_ann_${lc.id}` === itemId);
                const isFreshDraft = typeof item.createdAt === 'number' && now - item.createdAt < 45000;
                if (isActiveLiveAnn || isFreshDraft) {
                  map.set(itemId, item);
                }
              });
              return normalizeAndDeduplicateAnnouncements(Array.from(map.values()), deletedSet);
            });
          }

          const cfg = boot.config;
          if (cfg?.guestPolicy?.globalGuestAccessMode) {
            const mode = cfg.guestPolicy.globalGuestAccessMode;
            if (mode === 'specific_batches' || mode === 'all_batches' || mode === 'none') {
              setGlobalGuestAccessModeState(mode);
              try { secureStorage.setItem(STORAGE_KEYS.GUEST_ACCESS_MODE, mode); } catch {}
            }
          }
          if (cfg?.securityConfig) {
            setSecuritySettings((prev) => ({ ...prev, ...cfg.securityConfig }));
            try { secureStorage.setItem(STORAGE_KEYS.SECURITY_SETTINGS, JSON.stringify(cfg.securityConfig)); } catch {}
          }
          if (cfg?.studentFeatureAccess) {
            setStudentFeatureAccess((prev) => ({ ...prev, ...cfg.studentFeatureAccess }));
            try { secureStorage.setItem(STORAGE_KEYS.STUDENT_FEATURE_ACCESS, JSON.stringify(cfg.studentFeatureAccess)); } catch {}
          }
          if (cfg?.catalogMetaUpdatedAt) {
            const localBeacon = getCachedBatchCatalogBeacon();
            if (localBeacon && cfg.catalogMetaUpdatedAt !== localBeacon) {
              fetchBatchesFromFirestore({ forceRefresh: true })
                .then((cloudBatches) => {
                  if (cloudBatches && cloudBatches.length > 0) {
                    setBatches((prev) =>
                      hasArrayChanged(prev, cloudBatches, (b) => `${b.id}:${b.updatedAt || ''}:${b.isPublished}:${b.isPrivateRosterOnly}:${b.allowGuestAccess}:${b.title}`)
                        ? cloudBatches
                        : prev
                    );
                    setCachedBatchCatalogBeacon(cfg.catalogMetaUpdatedAt!);
                  }
                })
                .catch(() => {});
            } else if (!localBeacon) {
              setCachedBatchCatalogBeacon(cfg.catalogMetaUpdatedAt);
            }
          }
        })
        .catch(() => {});
    }

    const noop = () => {};
    // Always attach lightweight 1-doc catalog beacon & guest policy listeners for all users
    // so batch publication, free guest mode, and secret roster toggles propagate in real time.
    const unsubBatchCatalogBeacon = listenerManager.subscribeDocument(
      'master_catalog/batch_catalog_meta',
      () => doc(db, 'master_catalog', 'batch_catalog_meta'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          const serverBeacon = String(data.lastUpdatedAt || '');
          const localBeacon = getCachedBatchCatalogBeacon();
          const serverRevisions: Record<string, number> =
            data.batchRevisions && typeof data.batchRevisions === 'object' ? data.batchRevisions : {};
          const changedRevisionBatchIds = Object.keys(serverRevisions).filter((bId) => {
            const sRev = Number(serverRevisions[bId] || 0);
            const lRev = getCachedBatchRevision(bId);
            return sRev > lRev;
          });
          const globalChanged = Boolean(serverBeacon && serverBeacon !== localBeacon);

          // Skip if neither global beacon nor any per-batch revision changed
          if (serverBeacon && localBeacon && !globalChanged && changedRevisionBatchIds.length === 0) {
            return;
          }

          const handleBatchCatalogUpdate = async (cloudBatches: Batch[]) => {
            if (cloudBatches && cloudBatches.length > 0) {
              setBatches((prev) => {
                const isFallbackOnly = cloudBatches.length === 1 && cloudBatches[0].id === 'batch_testing_01';
                const hasCustomLocal = prev.some((b) => b.id !== 'batch_testing_01');
                if (isFallbackOnly && hasCustomLocal) return prev;
                const changed = hasArrayChanged(prev, cloudBatches, (b) => `${b.id}:${b.updatedAt || ''}:${b.isPublished}:${b.isPrivateRosterOnly}:${b.allowGuestAccess}:${b.title}`);
                if (!changed) return prev;
                try {
                  secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(cloudBatches));
                } catch {}
                return cloudBatches;
              });
            }
            if (serverBeacon) {
              setCachedBatchCatalogBeacon(serverBeacon);
            }
            changedRevisionBatchIds.forEach((bId) => {
              const sRev = Number(serverRevisions[bId] || 0);
              if (sRev > 0) setCachedBatchRevision(bId, sRev);
            });

            // Bust active batch curriculum TTL for changed batches
            const targetBustIds = changedRevisionBatchIds.length > 0
              ? changedRevisionBatchIds
              : (cloudBatches || []).map((cb) => cb.id);
            try {
              for (const bId of targetBustIds) {
                secureStorage.removeItem(`math_mock_batch_curr_time_${bId}`);
              }
            } catch {}

            // Real-time UI refresh for open batch or enrolled/guest-accessible batches in Test Library / Home
            const curActiveBatch = activeBatchIdRef.current;
            if (curActiveBatch && (globalChanged || changedRevisionBatchIds.includes(curActiveBatch))) {
              loadCurriculumForBatchRef.current?.(curActiveBatch, true).catch(() => {});
            }

            if ((globalChanged || changedRevisionBatchIds.length > 0) && !isMasterUser(auth.currentUser)) {
              const accessibleIds = Array.from(new Set([
                ...Array.from(verifiedCloudBatchIdsRef.current),
                ...(cloudBatches || [])
                  .filter((cb) => cb.isPublished !== false && (cb.allowGuestAccess || userRef.current.enrolledBatchIds.includes(cb.id)))
                  .map((cb) => cb.id),
              ]));
              const refreshIds = changedRevisionBatchIds.length > 0 && !globalChanged
                ? accessibleIds.filter((bId) => changedRevisionBatchIds.includes(bId))
                : accessibleIds;
              if (refreshIds.length > 0) {
                refreshIds.forEach((bId) => {
                  if (bId !== curActiveBatch) {
                    loadCurriculumForBatchRef.current?.(bId, true).catch(() => {});
                  }
                });
                Promise.all(
                  refreshIds.map((bId) =>
                    fetchBatchTestsFromFirestore(bId, true)
                      .then((ct) => ({ bId, tests: (ct || []).filter((t: any) => !isDeprecatedTest(t) && !isBatchTestPendingDelete(t)) }))
                      .catch(() => null)
                  )
                )
                  .then((results) => {
                    const validResults = results.filter((r): r is { bId: string; tests: any[] } => r !== null);
                    if (validResults.length === 0) return;
                    const fetchedByBatch = new Map(validResults.map((r) => [r.bId, r.tests]));
                    const allFetched = validResults.flatMap((r) => r.tests);
                    setBatchTests((prev) => {
                      const untouched = prev.filter((t) => !fetchedByBatch.has(t.batchId) && !isDeprecatedTest(t));
                      const next = [...untouched, ...allFetched];
                      if (!hasArrayChanged(prev, next, (t: any) => `${t.id || t.testId}:${t.batchId}:${t.title}:${t.updatedAt || ''}:${(t.questions || []).length}:${t.questionCount || 0}`)) {
                        return prev;
                      }
                      try {
                        secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
                      } catch {}
                      return next;
                    });
                  })
                  .catch(() => {});
              }
            }
          };

          if (globalChanged || !localBeacon) {
            fetchBatchesFromFirestore({ forceRefresh: globalChanged })
              .then((cloudBatches) => handleBatchCatalogUpdate(cloudBatches || []))
              .catch(() => {});
          } else {
            handleBatchCatalogUpdate(batchesRef.current || []).catch(() => {});
          }
        }
      }
    );

    // Real-time live listener for global guest policy across Master and Guest browsers
    // Equipped with singleton deduplication & visibility-aware background pausing
    const unsubPolicy = listenerManager.subscribeDocument(
      'master_catalog/lms_guest_policy',
      () => doc(db, 'master_catalog', 'lms_guest_policy'),
      (snap) => {
        if (snap.exists()) {
          const val = snap.data()?.globalGuestAccessMode;
          if (val === 'specific_batches' || val === 'all_batches' || val === 'none') {
            setGlobalGuestAccessModeState(val);
            try {
              secureStorage.setItem(STORAGE_KEYS.GUEST_ACCESS_MODE, val);
              for (const b of batchesRef.current) {
                secureStorage.removeItem(`math_mock_batch_curr_time_${b.id}`);
                secureStorage.removeItem(`math_mock_batch_curr_access_${b.id}`);
              }
            } catch {}
          }
        }
      },
      (err) => {
        console.warn('LMS policy live listener notice:', err);
      }
    );

    // Live listener for Master Console security configuration
    const unsubSecurity = attachFirestoreBootListeners ? listenerManager.subscribeDocument(
      'master_catalog/lms_security_config',
      () => doc(db, 'master_catalog', 'lms_security_config'),
      (snap) => {
        if (snap.exists()) {
          const val = snap.data() as Partial<SecuritySettingsConfig>;
          if (val) {
            setSecuritySettings((prev) => ({ ...prev, ...val }));
            try {
              secureStorage.setItem(STORAGE_KEYS.SECURITY_SETTINGS, JSON.stringify(val));
            } catch {}
          }
        }
      },
      (err) => {
        console.warn('LMS security config live listener notice:', err);
      }
    ) : noop;

    // Live listener for Master Console student feature access configuration
    const unsubStudentFeatures = attachFirestoreBootListeners ? listenerManager.subscribeDocument(
      'master_catalog/student_feature_access',
      () => doc(db, 'master_catalog', 'student_feature_access'),
      (snap) => {
        if (snap.exists()) {
          const val = snap.data() as Partial<StudentFeatureAccessConfig>;
          if (val) {
            setStudentFeatureAccess((prev) => ({ ...prev, ...val }));
            try {
              secureStorage.setItem(STORAGE_KEYS.STUDENT_FEATURE_ACCESS, JSON.stringify(val));
            } catch {}
          }
        }
      },
      (err) => {
        console.warn('LMS student feature access live listener notice:', err);
      }
    ) : noop;

    // Live listener for global announcements (admin/offline fallback; students hydrate from Edge-cached /api/bootstrap/public)
    const unsubAnnouncements = attachFirestoreBootListeners ? listenerManager.subscribeDocument(
      'master_catalog/lms_announcements',
      () => doc(db, 'master_catalog', 'lms_announcements'),
      (snap) => {
        if (snap.exists()) {
          const val = snap.data();
          if (Array.isArray(val?.list)) {
            // Robust parsing of deleted announcement IDs from Firestore (supports arrays and legacy maps)
            const rawDeleted = Array.isArray(val?.deletedIds)
              ? val.deletedIds
              : Array.isArray(val?.deletedIdsList)
              ? val.deletedIdsList
              : typeof val?.deletedIds === 'object' && val?.deletedIds !== null
              ? Object.values(val.deletedIds)
              : [];

            const firestoreDeletedIds = new Set<string>(
              rawDeleted.map((x: any) => String(x)).filter(Boolean)
            );

            // Persist all deleted IDs into local storage on this client (student or admin)
            firestoreDeletedIds.forEach((delId) => {
              addLocalDeletedAnnouncementId(delId);
              try {
                dismissNotificationId(`notif-ann-${delId}`);
              } catch {}
            });

            const localDeletedIds = getLocalDeletedAnnouncementIds();
            const allDeletedIds = new Set([...firestoreDeletedIds, ...localDeletedIds]);

            setAnnouncements((currentLocal) => {
              const map = new Map<string, Announcement>();

              // Authoritative published announcements from Firestore, strictly excluding deleted items
              val.list.forEach((item: Announcement) => {
                if (item?.id && !allDeletedIds.has(String(item.id))) {
                  map.set(String(item.id), item);
                }
              });

              // Preserve active live class notifications and freshly composed local drafts (<45s)
              const now = Date.now();
              currentLocal.forEach((item) => {
                if (!item?.id || map.has(String(item.id)) || allDeletedIds.has(String(item.id))) {
                  return;
                }
                const itemId = String(item.id);
                const isActiveLiveAnn =
                  itemId.startsWith('live_ann_') &&
                  liveClassesRef.current.some((lc) => `live_ann_${lc.id}` === itemId);
                const isFreshDraft = typeof item.createdAt === 'number' && now - item.createdAt < 45000;
                if (isActiveLiveAnn || isFreshDraft) {
                  map.set(itemId, item);
                }
              });

              const merged = normalizeAndDeduplicateAnnouncements(
                Array.from(map.values()),
                allDeletedIds
              );
              try {
                secureStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(merged));
              } catch {}
              return merged;
            });

            // Trigger notification update event so all notification views re-render
            try {
              window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
            } catch {}
          }
        }
      },
      (err) => {
        console.warn('LMS announcements live listener notice:', err);
      }
    ) : noop;

    // Live listener for bucketed announcements manifest (lightweight <10KB doc)
    let legacyMigrationAttempted = false;
    const unsubAnnouncementManifest = attachFirestoreBootListeners
      ? listenerManager.subscribeDocument(
          'master_catalog/lms_announcements_manifest',
          () => doc(db, 'master_catalog', 'lms_announcements_manifest'),
          async (snap) => {
            if (snap.exists()) {
              const manifestData = snap.data() as AnnouncementManifestRecord;
              if (Array.isArray(manifestData?.buckets) && manifestData.buckets.length > 0) {
                setAnnouncementManifest(manifestData);
                (manifestData.deletedIds || []).forEach((d) => {
                  if (d) addLocalDeletedAnnouncementId(String(d));
                });
                const deletedSet = new Set([
                  ...(manifestData.deletedIds || []).map(String),
                  ...getLocalDeletedAnnouncementIds(),
                ]);
                const synced = await syncLatestBucketFromManifest(manifestData);
                synced.loadedBucketIds.forEach((id) => loadedBucketIdsRef.current.add(id));
                setHasMoreAnnouncementBuckets(
                  manifestData.buckets.some((b) => !loadedBucketIdsRef.current.has(b.id))
                );
                setAnnouncements((currentLocal) => {
                  const map = new Map<string, Announcement>();
                  synced.items.forEach((item: Announcement) => {
                    if (item?.id && !deletedSet.has(String(item.id))) {
                      map.set(String(item.id), item);
                    }
                  });
                  const now = Date.now();
                  currentLocal.forEach((item) => {
                    if (!item?.id || map.has(String(item.id)) || deletedSet.has(String(item.id))) return;
                    const itemId = String(item.id);
                    const isActiveLiveAnn =
                      itemId.startsWith('live_ann_') &&
                      liveClassesRef.current.some((lc) => `live_ann_${lc.id}` === itemId);
                    const isFreshDraft = typeof item.createdAt === 'number' && now - item.createdAt < 45000;
                    if (isActiveLiveAnn || isFreshDraft) {
                      map.set(itemId, item);
                    }
                  });
                  return normalizeAndDeduplicateAnnouncements(Array.from(map.values()), deletedSet);
                });
                try {
                  window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
                } catch {}
              }
            } else if (!legacyMigrationAttempted && isMasterUser(auth.currentUser)) {
              legacyMigrationAttempted = true;
              try {
                const legacySnap = await getDoc(doc(db, 'master_catalog', 'lms_announcements'));
                if (legacySnap.exists()) {
                  const val = legacySnap.data();
                  const legacyList = Array.isArray(val?.list) ? (val.list as Announcement[]) : [];
                  const legacyDeleted = Array.isArray(val?.deletedIds) ? val.deletedIds.map(String) : [];
                  if (legacyList.length > 0) {
                    const split = splitAnnouncementsIntoBuckets(legacyList, legacyDeleted);
                    await migrateBucketsToRemote(split.manifest, split.buckets);
                    setAnnouncementManifest(split.manifest);
                  }
                }
              } catch (migErr) {
                console.warn('Legacy announcement bucket migration skipped:', migErr);
              }
            }
          },
          (err) => {
            console.warn('LMS announcement manifest listener notice:', err);
          }
        )
      : noop;

    return () => {
      unsubBatchCatalogBeacon();
      unsubPolicy();
      unsubSecurity();
      unsubStudentFeatures();
      unsubAnnouncements();
      unsubAnnouncementManifest();
    };
  }, []);

  // Proactively fetch tests for all active batches on startup with 15-minute SWR cache
  useEffect(() => {
    if (!batches || batches.length === 0) return;

    const BATCH_TESTS_SYNC_TTL_MS = 60 * 60 * 1000;
    const syncTimeKey = `${STORAGE_KEYS.BATCH_TESTS}_sync_time`;
    try {
      const lastSync = Number(secureStorage.getItem(syncTimeKey) || 0);
      if (lastSync > 0 && Date.now() - lastSync < BATCH_TESTS_SYNC_TTL_MS && batchTests.length > 0) {
        return;
      }
    } catch {}

    let isMounted = true;
    const syncActiveBatchTests = async () => {
      try {
        let hasUpdates = false;
        let currentTests = [...batchTests];

        for (const b of batches) {
          if (!b.id) continue;
          const isEnrolledOrAccessible =
            user.role === 'admin' ||
            user.enrolledBatchIds.includes(b.id) ||
            Boolean(b.allowGuestAccess) ||
            (b.isPublished !== false && b.isPrivateRosterOnly !== true);
          if (!isEnrolledOrAccessible) continue;
          try {
            const cloudTests = await fetchBatchTestsFromFirestore(b.id, true);
            if (Array.isArray(cloudTests)) {
              const filteredCloud = cloudTests.filter((ct) => !isPendingDeletedBatchTest(ct));
              const validCloudIds = new Set(
                filteredCloud.map((ct) => String(ct.testId || ct.id || '')).filter(Boolean)
              );
              const beforeLen = currentTests.length;
              currentTests = currentTests.filter(
                (t) => t.batchId !== b.id || validCloudIds.has(String(t.testId || t.id || ''))
              );
              if (currentTests.length !== beforeLen) {
                hasUpdates = true;
              }
              filteredCloud.forEach((ct) => {
                const cId = ct.testId || ct.id;
                if (!cId || isDeprecatedTest(ct)) return;
                if (Array.isArray(ct.questions) && ct.questions.length > 0) {
                  try {
                    secureStorage.setItem(`batch_${b.id}_test_${cId}`, JSON.stringify(ct));
                  } catch {}
                }
                const existingIdx = currentTests.findIndex(
                  (t) => (t.testId || t.id) === cId && t.batchId === b.id
                );
                if (existingIdx >= 0) {
                  const prevT = currentTests[existingIdx];
                  if (
                    ct.updatedAt !== prevT.updatedAt ||
                    ct.title !== prevT.title ||
                    ct.questionCount !== prevT.questionCount ||
                    ct.timeLimitMinutes !== prevT.timeLimitMinutes
                  ) {
                    hasUpdates = true;
                  }
                  currentTests[existingIdx] = { ...prevT, ...ct };
                } else {
                  currentTests.push(ct);
                  hasUpdates = true;
                }
              });
            }
          } catch {}
        }

        if (isMounted) {
          try {
            secureStorage.setItem(syncTimeKey, String(Date.now()));
          } catch {}
        }
        if (isMounted && hasUpdates) {
          const cleanList = currentTests.filter((t) => !isDeprecatedTest(t));
          setBatchTests(cleanList);
          try {
            secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(cleanList));
          } catch {}
          window.dispatchEvent(new CustomEvent('batch-tests-updated'));
          window.dispatchEvent(new CustomEvent('tests-published-updated'));
        }
      } catch (err) {
        console.warn('Batch tests background sync notice:', err);
      }
    };

    syncActiveBatchTests();
    const handleLocalTestEdit = (evt: Event) => {
      const detail = (evt as CustomEvent)?.detail;
      const editedTest = detail?.test;
      if (!editedTest?.id) return;
      setBatchTests((prev) => {
        let changed = false;
        const next = prev.map((bt) => {
          const btId = bt.testId || bt.id;
          if (btId === editedTest.id || (bt as any).originalTestId === editedTest.id) {
            changed = true;
            try {
              secureStorage.setItem(
                `batch_${bt.batchId}_test_${btId}`,
                JSON.stringify({ ...editedTest, batchId: bt.batchId })
              );
            } catch {}
            return {
              ...bt,
              title: editedTest.title || bt.title,
              topic: editedTest.topic || bt.topic,
              difficulty: (editedTest.difficulty as any) || bt.difficulty,
              timeLimitMinutes: editedTest.timeLimitMinutes || editedTest.time || bt.timeLimitMinutes,
              questionCount: Array.isArray(editedTest.questions) ? editedTest.questions.length : bt.questionCount,
              updatedAt: editedTest.updatedAt || new Date().toISOString(),
            };
          }
          return bt;
        });
        if (changed) {
          try {
            secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
          } catch {}
          return next;
        }
        return prev;
      });
    };
    window.addEventListener('batch-tests-updated', handleLocalTestEdit);
    return () => {
      isMounted = false;
      window.removeEventListener('batch-tests-updated', handleLocalTestEdit);
    };
  }, [batches.length]);

  // 2. Live Auth State & Cloud Firestore Student Enrollment Synchronization (Zero-Leakage Session Lifecycle)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        const email = (firebaseUser.email || '').toLowerCase().trim();
        const isMaster = isMasterUser(firebaseUser);

        if (isMaster) {
          // Master Admin: Fetch ALL active student enrollments across all batches from Cloud Firestore
          const allEnrollments = await fetchAllEnrollmentsFromFirestore();
          setEnrollments(allEnrollments || []);
          setBatches((prevBatches) =>
            prevBatches.map((b) => {
              const count = (allEnrollments || []).filter((e) => e.batchId === b.id && e.status === 'active').length;
              return { ...b, enrolledStudentsCount: Math.max(b.enrolledStudentsCount || 0, count) };
            })
          );
          setUser({
            id: firebaseUser.uid,
            name: firebaseUser.displayName || 'Master Admin',
            email,
            phone: firebaseUser.phoneNumber || '',
            role: 'admin',
            enrolledBatchIds: [], // Master admin has universal access via role: 'admin'
          });
        } else {
          // Student: Fetch ONLY their own authorized enrollments (1-Read Access)
          const { batchIds: cloudBatchIds, enrollments: cloudEnrollments } = await fetchStudentEnrollmentsFromFirestore(
            email,
            firebaseUser.phoneNumber
          );
          verifiedCloudBatchIdsRef.current = new Set(cloudBatchIds || []);
          setUser({
            id: firebaseUser.uid,
            name: firebaseUser.displayName || email.split('@')[0] || 'Student',
            email,
            phone: firebaseUser.phoneNumber || '',
            role: 'student',
            enrolledBatchIds: cloudBatchIds,
          });
          setEnrollments((prev) =>
            hasArrayChanged(prev, cloudEnrollments, (e) => `${e.id}:${e.batchId}:${e.status}:${e.expiresAt || ''}`)
              ? cloudEnrollments
              : prev
          );
          const openBatch = activeBatchIdRef.current;
          if (openBatch && verifiedCloudBatchIdsRef.current.has(openBatch)) {
            const cachedAccess = secureStorage.getItem(`math_mock_batch_curr_access_${openBatch}`);
            if (cachedAccess === 'guest' || !cachedAccess) {
              try {
                secureStorage.removeItem(`math_mock_batch_curr_time_${openBatch}`);
              } catch {}
              loadCurriculumForBatchRef.current?.(openBatch, true).catch(() => {});
            }
          }
          // Pre-hydrate batch tests for all enrolled batches so they appear immediately in Test Library
          if (Array.isArray(cloudBatchIds) && cloudBatchIds.length > 0) {
            Promise.all(
              cloudBatchIds.map((bId) =>
                fetchBatchTestsFromFirestore(bId, true)
                  .then((ct) => ({
                    bId,
                    tests: (ct || []).filter((t: any) => !isDeprecatedTest(t) && !isPendingDeletedBatchTest(t)),
                  }))
                  .catch(() => null)
              )
            )
              .then((results) => {
                const validResults = results.filter((r): r is { bId: string; tests: any[] } => r !== null);
                if (validResults.length === 0) return;
                const fetchedByBatch = new Map(validResults.map((r) => [r.bId, r.tests]));
                const allFetched = validResults.flatMap((r) => r.tests);
                allFetched.forEach((ct: any) => {
                  const cId = ct?.testId || ct?.id;
                  const bId = ct?.batchId;
                  if (bId && cId && Array.isArray(ct.questions) && ct.questions.length > 0) {
                    try {
                      secureStorage.setItem(`batch_${bId}_test_${cId}`, JSON.stringify(ct));
                    } catch {}
                  }
                });
                setBatchTests((prev) => {
                  const untouched = prev.filter((t) => !fetchedByBatch.has(t.batchId) && !isDeprecatedTest(t));
                  const next = [...untouched, ...allFetched];
                  if (!hasArrayChanged(prev, next, (t: any) => `${t.id || t.testId}:${t.batchId}:${t.title}:${t.updatedAt || ''}:${(t.questions || []).length}`)) {
                    return prev;
                  }
                  try {
                    secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
                  } catch {}
                  if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('tests-published-updated'));
                  }
                  return next;
                });
              })
              .catch(() => {});
          }
        }
      } else {
        verifiedCloudBatchIdsRef.current = new Set();
        // User logged out or unauthenticated: Check if a local guest session exists
        let guestUser: User | null = null;
        try {
          const saved = secureStorage.getItem(STORAGE_KEYS.USER);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed && parsed.role !== 'admin') {
              guestUser = parsed;
            }
          }
        } catch {}

        if (guestUser) {
          setUser(guestUser);
        } else {
          setUser({
            ...INITIAL_USER,
            enrolledBatchIds: [],
          });
        }
        setEnrollments([]);
      }
    });

    return () => unsubscribe();
  }, []);

  // Real-time listener for signed-in student's own active enrollments so admin
  // enroll/revoke updates reflect immediately on Web & Android without restart.
  useEffect(() => {
    const fbUser = auth.currentUser;
    if (!fbUser || user.role === 'admin' || isMasterUser(fbUser)) return;
    const cleanEmail = (fbUser.email || user.email || '').trim().toLowerCase();
    const cleanPhone = (fbUser.phoneNumber || user.phone || '').trim();
    if (!cleanEmail && !cleanPhone) return;

    const q = cleanEmail
      ? query(
          collection(db, 'batch_enrollments'),
          where('studentEmail', '==', cleanEmail),
          where('status', '==', 'active')
        )
      : query(
          collection(db, 'batch_enrollments'),
          where('studentPhone', '==', cleanPhone),
          where('status', '==', 'active')
        );

    let isFirstSnapshot = true;
    const unsub = onSnapshot(
      q,
      (snap) => {
        const nextBatchIds: string[] = [];
        const nextEnrollments: BatchEnrollment[] = [];
        snap.forEach((d) => {
          const data = d.data();
          if (data?.batchId && data?.status === 'active') {
            nextBatchIds.push(data.batchId);
            nextEnrollments.push({
              id: d.id,
              batchId: data.batchId,
              userId: data.userId || fbUser.uid,
              studentName: data.studentName || user.name || 'Student',
              studentEmail: data.studentEmail || cleanEmail || undefined,
              studentPhone: data.studentPhone || cleanPhone || undefined,
              enrolledAt: data.enrolledAt || new Date().toISOString(),
              expiresAt: data.expiresAt,
              status: 'active',
            });
          }
        });

        const uniqueBatchIds = Array.from(new Set(nextBatchIds));
        const prevBatchSet = new Set(verifiedCloudBatchIdsRef.current);
        const nextBatchSet = new Set(uniqueBatchIds);
        const changedIds = Array.from(new Set([...prevBatchSet, ...nextBatchSet])).filter(
          (id) => prevBatchSet.has(id) !== nextBatchSet.has(id)
        );

        verifiedCloudBatchIdsRef.current = nextBatchSet;
        setEnrollments((prev) =>
          hasArrayChanged(prev, nextEnrollments, (e) => `${e.id}:${e.batchId}:${e.status}:${e.expiresAt || ''}`)
            ? nextEnrollments
            : prev
        );
        setUser((prev) => {
          const prevIds = prev.enrolledBatchIds || [];
          const sameIds =
            prevIds.length === uniqueBatchIds.length &&
            prevIds.every((id, idx) => id === uniqueBatchIds[idx]);
          return sameIds ? prev : { ...prev, enrolledBatchIds: uniqueBatchIds };
        });

        try {
          const cacheKey = `math_mock_student_enrollments_${cleanEmail || cleanPhone}`;
          secureStorage.setItem(cacheKey, JSON.stringify({ batchIds: uniqueBatchIds, enrollments: nextEnrollments }));
          secureStorage.setItem(`${cacheKey}_time`, String(Date.now()));
        } catch {}

        if (!isFirstSnapshot && changedIds.length > 0) {
          changedIds.forEach((bId) => {
            try {
              secureStorage.removeItem(`math_mock_batch_curr_time_${bId}`);
              secureStorage.removeItem(`math_mock_batch_curr_access_${bId}`);
              if (typeof localStorage !== 'undefined') {
                localStorage.removeItem(`elevate_cf_curr_v1_${bId}_0`);
                localStorage.removeItem(`elevate_cf_curr_v1_${bId}_1`);
              }
            } catch {}
          });
        }
        isFirstSnapshot = false;
      },
      (err) => {
        console.warn('Student enrollment live listener notice:', err);
      }
    );

    return () => unsub();
  }, [user.id, user.email, user.phone, user.role]);

  // Sync state to SecureStorage Vault as zero-latency encrypted cache (enc_v2_...)
  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
  }, [user]);

  useEffect(() => {
    if (isBatchesHydrating && batches.length === 0) return;
    secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(batches));
  }, [batches, isBatchesHydrating]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.SUBJECTS, JSON.stringify(subjects));
  }, [subjects]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(chapters));
  }, [chapters]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(lectures));
  }, [lectures]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(watchProgress));
  }, [watchProgress]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(announcements));
  }, [announcements]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(personalNotes));
  }, [personalNotes]);

  // Role-based student roster data protection (DPDP Act 2023 compliance):
  // Never expose all students' PII (phone/email) in a non-admin student's browser storage
  useEffect(() => {
    if (user.role === 'admin' || (user as any).isMaster) {
      secureStorage.setItem(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    } else {
      secureStorage.removeItem(STORAGE_KEYS.STUDENTS);
    }
  }, [students, user.role]);

  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.ENROLLMENTS, JSON.stringify(enrollments));
  }, [enrollments]);

  const didMountBatchTestsRef = useRef(false);
  useEffect(() => {
    secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(batchTests));
    if (!didMountBatchTestsRef.current) {
      didMountBatchTestsRef.current = true;
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tests-published-updated'));
    }
  }, [batchTests]);

  // Apply theme class to HTML root element
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
    secureStorage.setItem(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const showSecurityToast = (msg: string) => {
    setSecurityToast(msg);
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    toastTimeoutRef.current = setTimeout(() => {
      setSecurityToast(null);
      toastTimeoutRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    // Global DevTools & Inspection Deterrence across all pages (Home, Batches, Tests, Curriculum)
    if (!securitySettings.enableDevToolsDeterrence) {
      return;
    }
    const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const isAdmin = user.role === 'admin' || (user as any).isMaster;

    // Preserve full developer tooling on localhost for admin, enforce globally in production & for students
    if (isLocal && isAdmin) {
      return;
    }

    const cleanup = enableContentSecurityDeterrence((reason) => {
      showSecurityToast(`🛡️ Security Shield: ${reason}`);
    });
    return cleanup;
  }, [securitySettings.enableDevToolsDeterrence, user.role]);

  const toggleRole = () => {
    setUser((prev) => ({
      ...prev,
      role: prev.role === 'admin' ? 'student' : 'admin',
    }));
  };

  // 3. Cloud Firestore Backed Batch CRUD
  const addBatch = async (batchData: Omit<Batch, 'id' | 'enrolledStudentsCount' | 'rating'>) => {
    const resolvedBanner = batchData.bannerUrl?.trim() || batchData.thumbnailUrl?.trim() || DEFAULT_HIGH_RES_BANNER;
    const activeWs = getActiveWorkspaceForUser(user?.email);
    const newBatch: Batch = {
      ...batchData,
      id: `batch_${Date.now()}`,
      rating: 5.0,
      enrolledStudentsCount: 0,
      isPublished: true,
      bannerUrl: resolvedBanner,
      thumbnailUrl: batchData.thumbnailUrl?.trim() || resolvedBanner,
      workspaceId: batchData.workspaceId || activeWs?.id || PRIMARY_WORKSPACE_ID,
      ownerEmail: batchData.ownerEmail || activeWs?.ownerEmail || user?.email?.toLowerCase(),
    };
    setBatches((prev) => {
      const next = [newBatch, ...prev];
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(next));
      } catch {}
      return next;
    });
    const res = await syncBatchToFirestore(newBatch);
    if (!res.success) {
      console.error('Batch sync failure:', res.error);
      const isPermError = String(res.error || '').toLowerCase().includes('permission');
      showSecurityToast(
        isPermError
          ? 'Firestore Permission Denied: Publish tenant firestore.rules in Firebase Console.'
          : `Warning: Cloud sync failed (${res.error}). Verify master account connection.`
      );
    } else {
      showSecurityToast(`Batch "${newBatch.title}" successfully synced to Cloud Firestore.`);
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ catalogMetaUpdatedAt: new Date().toISOString() }).catch(() => {});
      }
    }
  };

  const updateBatch = useCallback(async (id: string, updated: Partial<Batch>) => {
    let targetToSync: Batch | null = null;
    const nowIso = new Date().toISOString();
    setBatches((prev) => {
      const next = prev.map((b) => {
        if (b.id === id) {
          const merged = { ...b, ...updated, updatedAt: nowIso };
          targetToSync = merged;
          return merged;
        }
        return b;
      });
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(next));
        secureStorage.setItem('elevatelabs_cloud_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache_time', String(Date.now()));
      } catch {}
      return next;
    });

    try {
      const batchRef = doc(db, 'batches', id);
      await setDoc(
        batchRef,
        {
          ...updated,
          updatedAt: nowIso,
        },
        { merge: true }
      );
      touchBatchCatalogBeacon().catch(() => {});
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ catalogMetaUpdatedAt: nowIso }).catch(() => {});
      }
      window.dispatchEvent(new CustomEvent('batch-catalog-updated', { detail: { batchId: id, updated } }));
    } catch {
      if (targetToSync) {
        await syncBatchToFirestore(targetToSync).catch(() => {});
      }
    }
  }, []);

  const deleteBatch = async (id: string) => {
    setBatches((prev) => {
      const next = prev.filter((b) => b.id !== id);
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(next));
        secureStorage.setItem('elevatelabs_cloud_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache_time', String(Date.now()));
      } catch {}
      return next;
    });
    await deleteBatchFromFirestore(id);
  };

  const addSubject = (subjectData: Omit<Subject, 'id'>) => {
    const newSubject: Subject = {
      ...subjectData,
      id: `sub_${Date.now()}`,
    };
    setSubjects((prev) => [...prev, newSubject]);
  };

  const addChapter = (chapterData: Omit<Chapter, 'id'>) => {
    const newChapter: Chapter = {
      ...chapterData,
      id: `chap_${Date.now()}`,
    };
    setChapters((prev) => {
      const next = [...prev, newChapter];
      chaptersRef.current = next;
      return next;
    });
    syncChapterToFirestore(newChapter.batchId, newChapter).catch(() => {});
    scheduleD1CurriculumSync(newChapter.batchId);
  };

  const addFolder = useCallback((folderData: { batchId: string; title: string; parentId?: string | null; subjectId?: string; color?: string; description?: string }): Chapter => {
    const currentChapters = chaptersRef.current;
    const parent = folderData.parentId ? currentChapters.find((c) => c.id === folderData.parentId) : null;
    const siblingCount = currentChapters.filter((c) => c.batchId === folderData.batchId && (c.parentId || null) === (folderData.parentId || null)).length;
    const newFolder: Chapter = {
      id: `folder_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      batchId: folderData.batchId,
      subjectId: folderData.subjectId || parent?.subjectId || 'sub_general',
      title: folderData.title.trim(),
      description: folderData.description || '',
      parentId: folderData.parentId || null,
      folderType: 'folder',
      color: folderData.color || '#0b57d0',
      order: siblingCount + 1,
      testIds: [],
      pdfNotes: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const next = [...currentChapters, newFolder];
    chaptersRef.current = next;
    try {
      secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
    } catch {}
    setChapters((prev) => {
      if (prev.some((c) => c.id === newFolder.id)) return prev;
      const updated = [...prev, newFolder];
      chaptersRef.current = updated;
      return updated;
    });
    invalidateLocalCurriculumCache(newFolder.batchId);
    syncChapterToFirestore(newFolder.batchId, newFolder).catch(() => {});
    scheduleD1CurriculumSync(newFolder.batchId, 200);
    return newFolder;
  }, [scheduleD1CurriculumSync]);

  const updateChapter = useCallback((id: string, updated: Partial<Chapter>) => {
    setChapters((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, ...updated, updatedAt: new Date().toISOString() } : c));
      chaptersRef.current = next;
      try {
        secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
      } catch {}
      const target = next.find((c) => c.id === id);
      if (target) {
        invalidateLocalCurriculumCache(target.batchId);
        syncChapterToFirestore(target.batchId, target).catch(() => {});
        scheduleD1CurriculumSync(target.batchId, 200);
      }
      return next;
    });
  }, [scheduleD1CurriculumSync]);

  const deleteChapter = useCallback((id: string) => {
    const currentChapters = chaptersRef.current;
    const target = currentChapters.find((c) => c.id === id);
    if (!target) return;

    // Recursively collect all descendant folder ids
    const idsToDelete = new Set<string>([id]);
    let added = true;
    while (added) {
      added = false;
      currentChapters.forEach((c) => {
        if (c.parentId && idsToDelete.has(c.parentId) && !idsToDelete.has(c.id)) {
          idsToDelete.add(c.id);
          added = true;
        }
      });
    }

    const lectureIdsToDelete = lecturesRef.current
      .filter((l) => l.batchId === target.batchId && idsToDelete.has(l.chapterId))
      .map((l) => l.id);

    lectureIdsToDelete.forEach((lid) => pendingLocalLecturesRef.current.delete(lid));

    const nextChapters = currentChapters.filter((c) => !idsToDelete.has(c.id));
    chaptersRef.current = nextChapters;
    const nextLectures = lecturesRef.current.filter((l) => !idsToDelete.has(l.chapterId));
    lecturesRef.current = nextLectures;

    try {
      secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(nextChapters));
      secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(nextLectures));
    } catch {}

    setChapters(nextChapters);
    setLectures(nextLectures);

    invalidateLocalCurriculumCache(target.batchId);
    deleteChapterCascadeFromFirestore(target.batchId, Array.from(idsToDelete), lectureIdsToDelete).catch(() => {});
    scheduleD1CurriculumSync(target.batchId, 100);
  }, [scheduleD1CurriculumSync]);

  const addPdfNoteToChapter = useCallback((chapterId: string, noteData: Omit<PdfNote, 'id'>) => {
    const newNote: PdfNote = obfuscateBatchPdfNotes([
      {
        ...noteData,
        id: `pdf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      },
    ])[0];
    setChapters((prev) => {
      const next = prev.map((c) => {
        if (c.id !== chapterId) return c;
        const existingNotes = c.pdfNotes || [];
        return {
          ...c,
          pdfNotes: [...existingNotes, newNote],
          updatedAt: new Date().toISOString(),
        };
      });
      chaptersRef.current = next;
      const target = next.find((c) => c.id === chapterId);
      if (target) {
        Promise.all([
          syncChapterToFirestore(target.batchId, target).catch(() => {}),
          isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()
            ? cfSaveBatchCurriculum(target.batchId, {
                chapters: next.filter((c) => c.batchId === target.batchId),
                lectures: lecturesRef.current.filter((l) => l.batchId === target.batchId),
              }).catch(() => {})
            : Promise.resolve(),
        ])
          .then(() => {
            touchBatchCatalogBeacon(target.batchId).catch(() => {});
            triggerAdminPushBroadcast({
              title: 'New Study Notes PDF',
              body: newNote.title,
              batchId: target.batchId,
              data: {
                actionTab: 'batches',
                batchId: target.batchId,
                tagId: `notif-note-${newNote.id}`,
              },
            }).catch(() => {});
          })
          .catch(() => {});
      }
      return next;
    });
  }, [scheduleD1CurriculumSync]);

  const deletePdfNoteFromChapter = useCallback((chapterId: string, noteId: string) => {
    setChapters((prev) => {
      const next = prev.map((c) => {
        if (c.id !== chapterId) return c;
        return {
          ...c,
          pdfNotes: (c.pdfNotes || []).filter((n) => n.id !== noteId),
          updatedAt: new Date().toISOString(),
        };
      });
      chaptersRef.current = next;
      const target = next.find((c) => c.id === chapterId);
      if (target) {
        syncChapterToFirestore(target.batchId, target).catch(() => {});
        scheduleD1CurriculumSync(target.batchId);
      }
      return next;
    });
  }, [scheduleD1CurriculumSync]);

  const toggleTestInChapter = useCallback((chapterId: string, testId: string, testData?: any) => {
    setChapters((prev) => {
      let isAdded = false;
      const next = prev.map((c) => {
        if (c.id !== chapterId) return c;
        const currentTests = c.testIds || [];
        const exists = currentTests.includes(testId);
        isAdded = !exists;
        const newTestIds = exists ? currentTests.filter((t) => t !== testId) : [...currentTests, testId];
        return {
          ...c,
          testIds: newTestIds,
          updatedAt: new Date().toISOString(),
        };
      });
      const target = next.find((c) => c.id === chapterId);
      if (target) {
        chaptersRef.current = next;
        scheduleD1CurriculumSync(target.batchId, 100);
        try {
          secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
        } catch {}

        if (isAdded) {
          let testObj = testData || getCachedFullTest(testId);
          if (!testObj || !testObj.questions || testObj.questions.length === 0) {
            const fallbackCount = (testObj as any)?.questionCount || 20;
            const hydrated = hydrateQuestionsForTest(testObj || { id: testId, title: 'Curriculum Assessment' }, fallbackCount);
            testObj = {
              ...(testObj || {}),
              id: testId,
              title: testObj?.title || 'Curriculum Mock Test',
              topic: testObj?.topic || target.title || 'Curriculum Assessment',
              difficulty: (testObj?.difficulty as any) || 'medium',
              questions: hydrated,
              questionCount: hydrated.length,
            };
          }
          const dur = testObj ? getTestDurationMinutes(testObj) : 25;
          const card: BatchTestCard = {
            id: testId,
            testId: testId,
            batchId: target.batchId,
            chapterId: chapterId,
            folderId: chapterId,
            title: testObj?.title || 'Curriculum Mock Test',
            topic: testObj?.topic || target.title || 'Curriculum Assessment',
            timeLimitMinutes: dur,
            time: dur,
            durationMinutes: dur,
            questionCount: testObj?.questions?.length || (testObj as any)?.questionCount || 20,
            difficulty: (testObj?.difficulty as any) || 'medium',
            passingScorePercentage: testObj?.passingScorePercentage || 40,
            paperRevision: (testObj as any)?.paperRevision || 1,
            revisionNumber: (testObj as any)?.revisionNumber || 1,
            catalogChunkId: 'chunk_1',
            chunkEstimatedBytes: 85 * 1024,
            publishedAt: new Date().toISOString(),
          };
          Promise.all([
            syncChapterToFirestore(target.batchId, target).catch(() => {}),
            publishTestToBatchCatalog(target.batchId, testObj).catch(() => {}),
            syncBatchTestToFirestore(target.batchId, {
              ...card,
              questions: testObj.questions || [],
            }).catch(() => {}),
            isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()
              ? cfPublishCatalogTest({
                  batchId: target.batchId,
                  workspaceId: (testObj as any).workspaceId || 'primary',
                  test: {
                    ...(testObj as any),
                    id: testId,
                    testId,
                    questions: testObj.questions || [],
                  },
                  card: card as unknown as Record<string, unknown>,
                }).catch(() => {})
              : Promise.resolve(),
          ])
            .then(() => {
              touchBatchCatalogBeacon(target.batchId).catch(() => {});
            })
            .catch(() => {});
          setBatchTests((btPrev) => {
            const filtered = btPrev.filter((b) => (b.testId || b.id) !== testId || b.batchId !== target.batchId);
            const updatedBt = [card, ...filtered];
            try {
              secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(updatedBt));
            } catch {}
            return updatedBt;
          });
        } else {
          // Unlink & delete test from batch and cloud
          setBatchTests((btPrev) => {
            const updatedBt = btPrev.filter((b) => (b.testId || b.id) !== testId || b.batchId !== target.batchId);
            try {
              secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(updatedBt));
            } catch {}
            return updatedBt;
          });
          deleteBatchTestFromFirestore(target.batchId, testId).catch(() => {});
        }
        touchBatchCatalogBeacon().catch(() => {});
      }
      return next;
    });
  }, []);

  const getBreadcrumbs = useCallback((chapterId: string | null, batchId: string) => {
    const crumbs: Array<{ id: string | null; title: string }> = [
      { id: null, title: 'All Folders' }
    ];
    if (!chapterId) return crumbs;

    const path: Array<{ id: string; title: string }> = [];
    let currentId: string | null = chapterId;
    const visited = new Set<string>();

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const node = chapters.find((c) => c.id === currentId && c.batchId === batchId);
      if (!node) break;
      path.unshift({ id: node.id, title: node.title });
      currentId = node.parentId || null;
    }

    return [...crumbs, ...path];
  }, [chapters]);

  const getSubfolders = useCallback((batchId: string, parentId: string | null = null) => {
    return chapters.filter((c) => {
      if (c.batchId !== batchId) return false;
      if (!parentId) {
        return !c.parentId; // null or undefined means root
      }
      return c.parentId === parentId;
    }).sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [chapters]);

  const pendingLocalLecturesRef = useRef<Map<string, { lecture: Lecture; expiresAt: number }>>(new Map());
  const pendingDeletedBatchTestIdsRef = useRef<Map<string, number>>(new Map());
  const isBatchTestPendingDelete = (t: any): boolean => {
    if (!t) return false;
    const now = Date.now();
    for (const [k, exp] of pendingDeletedBatchTestIdsRef.current.entries()) {
      if (exp <= now) pendingDeletedBatchTestIdsRef.current.delete(k);
    }
    const ids = [t.id, t.testId, t.originalTestId].filter(Boolean).map(String);
    return ids.some((id) => (pendingDeletedBatchTestIdsRef.current.get(id) || 0) > now);
  };

  const mergePendingLectures = useCallback((batchId: string, cloudLecs: Lecture[]): Lecture[] => {
    const now = Date.now();
    const cloudIds = new Set(cloudLecs.map((l) => l.id));
    const merged = [...cloudLecs];
    for (const [id, entry] of pendingLocalLecturesRef.current.entries()) {
      if (entry.expiresAt <= now || cloudIds.has(id)) {
        pendingLocalLecturesRef.current.delete(id);
        continue;
      }
      if (entry.lecture.batchId === batchId) {
        merged.push(entry.lecture);
      }
    }
    return merged.sort((a, b) => (a.order || 0) - (b.order || 0));
  }, []);

  const addLecture = useCallback((lectureData: Omit<Lecture, 'id' | 'createdAt'>) => {
    const nowIso = new Date().toISOString();
    const newLecture: Lecture = {
      ...lectureData,
      pdfNotes: obfuscateBatchPdfNotes(lectureData.pdfNotes),
      ...(Array.isArray(lectureData.notes) ? { notes: obfuscateBatchPdfNotes(lectureData.notes) } : {}),
      id: `lec_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    pendingLocalLecturesRef.current.set(newLecture.id, {
      lecture: newLecture,
      expiresAt: Date.now() + 15_000,
    });
    setLectures((prev) => {
      const next = [...prev, newLecture];
      lecturesRef.current = next;
      try {
        secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(next));
      } catch {}
      return next;
    });
    scheduleD1CurriculumSync(newLecture.batchId);
    syncLectureToFirestore(newLecture.batchId, newLecture)
      .then(() => {
        triggerAdminPushBroadcast({
          title: 'New Video Lecture',
          body: newLecture.title,
          batchId: newLecture.batchId,
          data: {
            actionTab: 'batches',
            batchId: newLecture.batchId,
            lectureId: newLecture.id,
            tagId: `notif-lec-${newLecture.id}`,
          },
        }).catch(() => {});
      })
      .catch((err: any) => {
      pendingLocalLecturesRef.current.delete(newLecture.id);
      showSecurityToast(
        `Could not save lecture to cloud: ${err?.code || err?.message || 'Permission or validation error'}`
      );
    });
    return newLecture;
  }, [showSecurityToast, scheduleD1CurriculumSync]);

  const updateLecture = useCallback((id: string, updated: Partial<Lecture>) => {
    const nowIso = new Date().toISOString();
    const safeUpdated: Partial<Lecture> = {
      ...updated,
      ...(Array.isArray(updated.pdfNotes) ? { pdfNotes: obfuscateBatchPdfNotes(updated.pdfNotes) } : {}),
      ...(Array.isArray(updated.notes) ? { notes: obfuscateBatchPdfNotes(updated.notes) } : {}),
    };
    setLectures((prev) => {
      const next = prev.map((l) => (l.id === id ? { ...l, ...safeUpdated, updatedAt: nowIso } : l));
      lecturesRef.current = next;
      const target = next.find((l) => l.id === id);
      if (target) {
        pendingLocalLecturesRef.current.set(target.id, {
          lecture: target,
          expiresAt: Date.now() + 15_000,
        });
        syncLectureToFirestore(target.batchId, target).catch((err: any) => {
          showSecurityToast(
            `Could not update lecture in cloud: ${err?.code || err?.message || 'Permission or validation error'}`
          );
        });
        scheduleD1CurriculumSync(target.batchId);
      }
      try {
        secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [showSecurityToast, scheduleD1CurriculumSync]);

  const deleteLecture = useCallback((id: string) => {
    pendingLocalLecturesRef.current.delete(id);
    const currentLectures = lecturesRef.current;
    const target = currentLectures.find((l) => l.id === id);
    const next = currentLectures.filter((l) => l.id !== id);
    lecturesRef.current = next;
    try {
      secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(next));
    } catch {}
    setLectures(next);
    if (target?.batchId) {
      invalidateLocalCurriculumCache(target.batchId);
      deleteLectureFromFirestore(target.batchId, id).catch(() => {});
      scheduleD1CurriculumSync(target.batchId, 100);
    }
    window.dispatchEvent(new CustomEvent('lecture-deleted', { detail: { id } }));
  }, [scheduleD1CurriculumSync]);

  const curriculumDebounceTimers = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const activeCurriculumPromises = useRef<Map<string, Promise<void>>>(new Map());

  const CURRICULUM_TTL_MS = 5 * 60 * 1000; // 5m TTL (invalidated immediately on admin edit via catalog beacon)

  const chapterSyncFingerprint = (c: any) =>
    `${c.id}:${c.batchId}:${c.title}:${c.order}:${c.updatedAt || ''}:${(c.pdfNotes || []).map((n: any) => `${n.id}:${n.title || ''}`).join(',')}:${(c.testIds || []).join(',')}`;

  const lectureSyncFingerprint = (l: any) =>
    `${l.id}:${l.batchId}:${l.chapterId}:${l.title}:${l.videoUrl || ''}:${l.pdfUrl || ''}:${l.isFreePreview}:${l.updatedAt || ''}:${(l.pdfNotes || []).map((n: any) => `${n.id}:${n.title || ''}`).join(',')}`;

  const loadCurriculumForBatch = useCallback(async (batchId: string, forceRefresh = false) => {
    if (!batchId) return;

    const getAccessState = () => {
      const batchReady = batchesRef.current.some((b) => b.id === batchId);
      const hasFullAccess = isEnrolledRef.current(batchId) || isGuestAllowedRef.current(batchId);
      const guestOnly = userRef.current.role !== 'admin' && !hasFullAccess;
      return { batchReady, hasFullAccess, guestOnly, currentAccessKey: `v2:${hasFullAccess}` };
    };

    const initialAccess = getAccessState();

    // Skip redundant Firestore collection scans if local cache is fresh (<4h),
    // access permissions haven't changed, and no beacon revision bump requested a refresh.
    if (!forceRefresh && initialAccess.batchReady) {
      const inFlight = activeCurriculumPromises.current.get(batchId);
      if (inFlight) return inFlight;

      try {
        const lastSyncAt = Number(secureStorage.getItem(`math_mock_batch_curr_time_${batchId}`) || 0);
        const lastAccessKey = secureStorage.getItem(`math_mock_batch_curr_access_${batchId}`);
        const hasCachedChaps = chaptersRef.current.some((c) => c.batchId === batchId);
        if (
          hasCachedChaps &&
          lastAccessKey === initialAccess.currentAccessKey &&
          lastSyncAt > 0 &&
          Date.now() - lastSyncAt < CURRICULUM_TTL_MS
        ) {
          return;
        }
      } catch {}
    }

    const executeLoad = async () => {
      try {
        const liveAccess = getAccessState();
        const { chapters: cloudChaps, lectures: cloudLecs, fromCloud } = await fetchBatchCurriculumFromFirestore(
          batchId,
          liveAccess.guestOnly,
          forceRefresh || liveAccess.currentAccessKey !== secureStorage.getItem(`math_mock_batch_curr_access_${batchId}`)
        );
        if (fromCloud === false) return;

        if (liveAccess.batchReady) {
          try {
            secureStorage.setItem(`math_mock_batch_curr_time_${batchId}`, String(Date.now()));
            secureStorage.setItem(`math_mock_batch_curr_access_${batchId}`, liveAccess.currentAccessKey);
          } catch {}
        }

        // 1. Authoritative Chapter Reconciliation:
        // Replace chapters for batchId with cloud chapters (even if empty when all folders were deleted)
        setChapters((prev) => {
          const otherBatchChaps = prev.filter((c) => c.batchId !== batchId);
          const next = [...otherBatchChaps, ...cloudChaps];
          if (!hasArrayChanged(prev, next, chapterSyncFingerprint)) {
            return prev;
          }
          chaptersRef.current = next;
          try {
            secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
          } catch {}
          return next;
        });

        // 2. Authoritative Lecture Reconciliation:
        // Cloud is the single source of truth for batchId.
        // Replace batchId lectures with cloudLecs (purging deleted & orphaned ones completely!)
        setLectures((prev) => {
          const otherBatchLecs = prev.filter((l) => l.batchId !== batchId);
          const next = [...otherBatchLecs, ...mergePendingLectures(batchId, cloudLecs)];
          if (!hasArrayChanged(prev, next, lectureSyncFingerprint)) {
            return prev;
          }
          lecturesRef.current = next;
          try {
            secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(next));
          } catch {}
          return next;
        });

        // 3. Batch Tests Authoritative Reconciliation
        fetchBatchTestsFromFirestore(batchId, forceRefresh).then((cloudTests) => {
          const cleanCloud = (cloudTests || []).filter((t: any) => !isDeprecatedTest(t) && !isBatchTestPendingDelete(t));
          cleanCloud.forEach((ct: any) => {
            const cId = ct?.testId || ct?.id;
            if (cId && Array.isArray(ct.questions) && ct.questions.length > 0) {
              try {
                secureStorage.setItem(`batch_${batchId}_test_${cId}`, JSON.stringify(ct));
              } catch {}
            }
          });
          let savedNext: BatchTestCard[] | null = null;
          setBatchTests((prev) => {
            const otherBatchTests = prev.filter((t) => t.batchId !== batchId && !isDeprecatedTest(t));
            const next = [...otherBatchTests, ...cleanCloud];
            if (!hasArrayChanged(prev, next, (t: any) => `${t.id || t.testId}:${t.batchId}:${t.title}:${t.updatedAt || ''}:${(t.questions || []).length}:${t.questionCount || 0}`)) {
              return prev;
            }
            savedNext = next;
            try {
              secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
            } catch {}
            return next;
          });
          setTimeout(() => {
            if (savedNext && typeof window !== 'undefined') {
              try {
                secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(savedNext));
              } catch {}
              window.dispatchEvent(new CustomEvent('tests-published-updated'));
            }
          }, 0);
        }).catch(() => {});
      } catch (err) {
        console.warn(`Curriculum load error for batch ${batchId}:`, err);
      } finally {
        activeCurriculumPromises.current.delete(batchId);
      }
    };

    // Debounce rapid successive calls (e.g. 3 simultaneous onSnapshot listeners)
    return new Promise<void>((resolve) => {
      const existingTimer = curriculumDebounceTimers.current.get(batchId);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      const timer = setTimeout(() => {
        curriculumDebounceTimers.current.delete(batchId);
        const p = executeLoad();
        activeCurriculumPromises.current.set(batchId, p);
        p.then(resolve).catch(() => resolve());
      }, 150);

      curriculumDebounceTimers.current.set(batchId, timer);
    });
  }, []);

  // Reconcile enrolled/cached batch curriculum against 1-doc catalog beacon on startup & user change
  // so deleted folders & recordings disappear immediately from Home, Updates, and Batches
  const reconciledRevKeyRef = useRef<string>('');
  useEffect(() => {
    if (!batches || batches.length === 0) return;
    if (isMasterUser(auth.currentUser)) return;
    const accessibleBatchIds = Array.from(
      new Set([
        ...(user.enrolledBatchIds || []),
        ...batches.filter((b) => isEnrolledRef.current(b.id)).map((b) => b.id),
      ])
    ).slice(0, 8);
    if (accessibleBatchIds.length === 0) return;

    const sig = `${user.id}:${accessibleBatchIds.sort().join(',')}`;
    if (reconciledRevKeyRef.current === sig) return;
    reconciledRevKeyRef.current = sig;

    let isMounted = true;
    getDoc(doc(db, 'master_catalog', 'batch_catalog_meta'))
      .then(async (metaSnap) => {
        if (!isMounted || !metaSnap.exists()) return;
        const data = metaSnap.data() as any;
        for (const bId of accessibleBatchIds) {
          const key = cleanKeyForFirestore(bId);
          const serverRev = Math.max(
            Number(data?.batchRevisions?.[key] || 0),
            Number(data?.[`batchRevisions.${key}`] || 0)
          );
          const localRev = getCachedBatchRevision(bId);
          const lastSyncAt = Number(secureStorage.getItem(`math_mock_batch_curr_time_${bId}`) || 0);
          if (serverRev > localRev) {
            invalidateLocalCurriculumCache(bId);
            await loadCurriculumForBatch(bId, true);
            setCachedBatchRevision(bId, serverRev);
          } else if (lastSyncAt === 0) {
            await loadCurriculumForBatch(bId, false);
          }
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [batches, user.id, user.enrolledBatchIds, loadCurriculumForBatch]);

  /**
   * Hydrate curriculum state directly from an active Firestore onSnapshot payload,
   * eliminating redundant getDocs re-fetches on mount and live edits.
   */
  const applyBatchCurriculumSnapshot = useCallback(
    (batchId: string, kind: 'chapters' | 'lectures' | 'tests', snap: any) => {
      if (!batchId || !snap) return;
      if (kind === 'chapters') {
        const cloudChaps = mapChaptersSnapshot(batchId, snap);
        setChapters((prev) => {
          const otherBatchChaps = prev.filter((c) => c.batchId !== batchId);
          const next = [...otherBatchChaps, ...cloudChaps];
          if (!hasArrayChanged(prev, next, chapterSyncFingerprint)) {
            return prev;
          }
          chaptersRef.current = next;
          try {
            secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
          } catch {}
          return next;
        });
        masterSnapshotsLoadedRef.current.add(`${batchId}:chaps`);
        if (
          masterSnapshotsLoadedRef.current.has(`${batchId}:lecs`) &&
          !d1HealedBatchesRef.current.has(batchId)
        ) {
          d1HealedBatchesRef.current.add(batchId);
          scheduleD1CurriculumSync(batchId, 400);
        }
        return;
      }

      if (kind === 'lectures') {
        const cloudLecs = mapLecturesSnapshot(batchId, snap);
        setLectures((prev) => {
          const otherBatchLecs = prev.filter((l) => l.batchId !== batchId);
          const next = [...otherBatchLecs, ...mergePendingLectures(batchId, cloudLecs)];
          if (!hasArrayChanged(prev, next, lectureSyncFingerprint)) {
            return prev;
          }
          lecturesRef.current = next;
          try {
            secureStorage.setItem(STORAGE_KEYS.LECTURES, JSON.stringify(next));
          } catch {}
          return next;
        });
        masterSnapshotsLoadedRef.current.add(`${batchId}:lecs`);
        if (
          masterSnapshotsLoadedRef.current.has(`${batchId}:chaps`) &&
          !d1HealedBatchesRef.current.has(batchId)
        ) {
          d1HealedBatchesRef.current.add(batchId);
          scheduleD1CurriculumSync(batchId, 400);
        }
        return;
      }

      if (kind === 'tests') {
        const rawTests = mapBatchTestsSnapshot(batchId, snap);
        if (rawTests.length === 0) {
          // Legacy catalog/manifest fallback only when subcollection is empty
          fetchBatchTestsFromFirestore(batchId)
            .then((cloudTests) => {
              const cleanCloud = (cloudTests || []).filter((t: any) => !isDeprecatedTest(t) && !isBatchTestPendingDelete(t));
              setBatchTests((prev) => {
                const otherBatchTests = prev.filter((t) => t.batchId !== batchId && !isDeprecatedTest(t));
                const next = [...otherBatchTests, ...cleanCloud];
                if (!hasArrayChanged(prev, next, (t: any) => `${t.id || t.testId}:${t.batchId}:${t.title}:${t.updatedAt || ''}:${(t.questions || []).length}`)) {
                  return prev;
                }
                try {
                  secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
                } catch {}
                return next;
              });
            })
            .catch(() => {});
          return;
        }
        const cleanCloud = rawTests.filter((t: any) => !isDeprecatedTest(t) && !isBatchTestPendingDelete(t));
        cleanCloud.forEach((ct: any) => {
          const cId = ct?.testId || ct?.id;
          if (cId && Array.isArray(ct.questions) && ct.questions.length > 0) {
            try {
              secureStorage.setItem(`batch_${batchId}_test_${cId}`, JSON.stringify(ct));
            } catch {}
          }
        });
        setBatchTests((prev) => {
          const otherBatchTests = prev.filter((t) => t.batchId !== batchId && !isDeprecatedTest(t));
          const next = [...otherBatchTests, ...cleanCloud];
          if (!hasArrayChanged(prev, next, (t: any) => `${t.id || t.testId}:${t.batchId}:${t.title}:${t.updatedAt || ''}:${(t.questions || []).length}`)) {
            return prev;
          }
          try {
            secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
          } catch {}
          return next;
        });
      }
    },
    []
  );
  loadCurriculumForBatchRef.current = loadCurriculumForBatch;

  const updateWatchProgress = (lectureId: string, currentSeconds: number, totalSeconds: number) => {
    const isCompleted = totalSeconds > 0 && currentSeconds >= totalSeconds * 0.9;
    const lecObj = lectures.find((l) => l.id === lectureId);
    const batchObj = batches.find((b) => b.id === (lecObj?.batchId || activeBatchId));
    const resolvedWsId = batchObj?.workspaceId || activeAppInstituteId;

    setWatchProgress((prev) => {
      const wasCompleted = prev[lectureId]?.isCompleted || false;
      const nextCompleted = wasCompleted || isCompleted;

      // Milestone Completion Sync: If newly completed, record lightweight completion status in Firestore (1 write per completed video, 0 during streaming)
      if (!wasCompleted && nextCompleted) {
        const studentUid = auth.currentUser?.uid || (user?.id && user.id !== 'guest' ? user.id : null);
        if (studentUid) {
          const payload = {
            lectureId,
            batchId: lecObj?.batchId || activeBatchId || undefined,
            workspaceId: resolvedWsId,
            isCompleted: true,
            watchedSeconds: Math.round(currentSeconds),
            totalSeconds: Math.round(totalSeconds),
            completedAt: new Date().toISOString(),
          };

          const progressDocRef = doc(db, 'users', studentUid, 'lecture_progress', lectureId);
          setDoc(progressDocRef, sanitizeForFirestore(payload), { merge: true }).catch(() => {});

          // Zero-Waste Compact Document Summary (Enables 1 single read for Admin Master Console)
          const summaryDocRef = doc(db, 'user_progress', studentUid);
          setDoc(summaryDocRef, sanitizeForFirestore({
            [`lectures.${lectureId}`]: payload,
            'stats.lastActiveAt': Date.now()
          }), { merge: true }).catch(() => {});
        }
      }

      return {
        ...prev,
        [lectureId]: {
          lectureId,
          watchedSeconds: currentSeconds,
          totalSeconds,
          isCompleted: nextCompleted,
          lastWatchedAt: new Date().toISOString(),
          workspaceId: prev[lectureId]?.workspaceId || resolvedWsId,
        },
      };
    });

    if (totalSeconds > 0) {
      const roundedMins = Math.max(1, Math.round(totalSeconds / 60));
      const exactSeconds = Math.round(totalSeconds);
      setLectures((prev) =>
        prev.map((l) => {
          if (l.id === lectureId && (l.durationSeconds !== exactSeconds || l.durationMinutes !== roundedMins)) {
            const updated = { ...l, durationSeconds: exactSeconds, durationMinutes: roundedMins };
            syncLectureToFirestore(l.batchId, updated).catch(() => {});
            return updated;
          }
          return l;
        })
      );
    }
  };

  const loadOlderAnnouncements = useCallback(async () => {
    if (isLoadingMoreAnnouncements) return;
    setIsLoadingMoreAnnouncements(true);
    try {
      const manifest =
        announcementManifest ||
        (await getCachedAnnouncementManifest()) ||
        (await fetchManifestFromRemote(false));
      if (!manifest || !Array.isArray(manifest.buckets) || manifest.buckets.length === 0) {
        setHasMoreAnnouncementBuckets(false);
        return;
      }
      const res = await loadNextOlderBucket(manifest, loadedBucketIdsRef.current);
      if (res.bucketId) {
        loadedBucketIdsRef.current.add(res.bucketId);
      }
      setHasMoreAnnouncementBuckets(
        manifest.buckets.some((b) => !loadedBucketIdsRef.current.has(b.id))
      );
      if (res.items.length > 0) {
        const deletedSet = new Set([
          ...(manifest.deletedIds || []).map(String),
          ...getLocalDeletedAnnouncementIds(),
        ]);
        setAnnouncements((prev) =>
          normalizeAndDeduplicateAnnouncements([...prev, ...res.items], deletedSet)
        );
      }
    } catch (err) {
      console.warn('Failed to load older announcement bucket:', err);
    } finally {
      setIsLoadingMoreAnnouncements(false);
    }
  }, [announcementManifest, isLoadingMoreAnnouncements]);

  const addAnnouncement = (annData: Omit<Announcement, 'id'>) => {
    const batchWs = annData.batchId ? batches.find((b) => b.id === annData.batchId)?.workspaceId : undefined;
    const activeWs = getActiveWorkspaceForUser(user?.email);
    const rawAnn: Announcement = {
      ...annData,
      id: `ann_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      workspaceId: annData.workspaceId || batchWs || activeWs?.id || activeAppInstituteId,
      createdAt: Date.now(),
      date: annData.date || new Date().toISOString(),
    };
    const newAnn: Announcement = sanitizeForFirestore(rawAnn);
    let computedNext: Announcement[] = [];
    setAnnouncements((prev) => {
      const next = normalizeAndDeduplicateAnnouncements([newAnn, ...prev]);
      computedNext = next;
      try {
        secureStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(next));
      } catch {}
      return next;
    });
    const listToPersist =
      computedNext.length > 0 ? computedNext : normalizeAndDeduplicateAnnouncements([newAnn, ...announcements]);
    const deletedList = Array.from(getLocalDeletedAnnouncementIds());

    // Primary unlimited bucketed write (Firestore announcement_buckets + Cloudflare D1/KV)
    addAnnouncementToBuckets(newAnn, listToPersist, deletedList)
      .then((nextManifest) => {
        setAnnouncementManifest(nextManifest);
        if (nextManifest.activeBucketId) {
          loadedBucketIdsRef.current.add(nextManifest.activeBucketId);
        }
        triggerAdminPushBroadcast({
          title: newAnn.title || 'New Announcement',
          body: newAnn.message || 'Tap to view update',
          batchId: newAnn.batchId,
          data: {
            actionTab: 'notifications',
            tagId: `notif-ann-${newAnn.id}`,
            ...(newAnn.batchId ? { batchId: newAnn.batchId } : {}),
          },
        }).catch(() => {});
      })
      .catch((err) => {
        console.warn('Failed to sync announcement to buckets:', err);
      });

    // Legacy single-doc mirror ONLY while payload is safely below Firestore 1 MiB limit
    if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
      cfSaveAnnouncements({ list: listToPersist, deletedIds: deletedList }).catch(() => {});
    }
    if (estimateBucketDocBytes('legacy', listToPersist) <= BUCKET_MAX_BYTES * 2) {
      setDoc(
        doc(db, 'master_catalog', 'lms_announcements'),
        sanitizeForFirestore({ list: listToPersist, updatedAt: new Date().toISOString() }),
        { merge: true }
      ).catch(() => {});
    }
    showSecurityToast('Broadcast post published');
  };

  const updateAnnouncement = useCallback((id: string, updated: Partial<Announcement>) => {
    setAnnouncements((prev) => {
      const next = prev.map((a) => (a.id === id ? sanitizeForFirestore({ ...a, ...updated }) : a));
      try {
        secureStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(next));
      } catch {}
      updateAnnouncementInBuckets(id, updated).catch((err) => {
        console.warn('Failed to update announcement in bucket:', err);
      });
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSaveAnnouncements({ list: next, deletedIds: Array.from(getLocalDeletedAnnouncementIds()) }).catch(() => {});
      }
      if (estimateBucketDocBytes('legacy', next) <= BUCKET_MAX_BYTES * 2) {
        setDoc(
          doc(db, 'master_catalog', 'lms_announcements'),
          sanitizeForFirestore({ list: next, updatedAt: new Date().toISOString() }),
          { merge: true }
        ).catch(() => {});
      }
      return next;
    });
    showSecurityToast('Broadcast post updated');
  }, []);

  const deleteAnnouncement = useCallback((id: string) => {
    if (!id) return;
    const cleanId = String(id).trim();
    addLocalDeletedAnnouncementId(cleanId);

    // Dismiss any corresponding notification on this device immediately
    try {
      dismissNotificationId(`notif-ann-${cleanId}`);
      window.dispatchEvent(
        new CustomEvent('elevate-inapp-notification-dismiss', { detail: { id: `notif-ann-${cleanId}` } })
      );
      window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
    } catch {}

    let removedBatchId: string | undefined;
    setAnnouncements((prev) => {
      const targetAnn = prev.find((a) => a.id === cleanId);
      removedBatchId = targetAnn?.batchId;
      const next = prev.filter((a) => a.id !== cleanId);
      try {
        secureStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(next));
      } catch {}

      const allDeletedList = Array.from(getLocalDeletedAnnouncementIds());
      deleteAnnouncementInBuckets(cleanId)
        .then(() => {
          triggerAdminPushRetract({
            tagId: `notif-ann-${cleanId}`,
            announcementId: cleanId,
            batchId: removedBatchId,
          }).catch(() => {});
        })
        .catch((err) => {
          console.warn('Failed to delete announcement from bucket:', err);
        });

      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSaveAnnouncements({ list: next, deletedIds: allDeletedList }).catch(() => {});
      }

      if (estimateBucketDocBytes('legacy', next) <= BUCKET_MAX_BYTES * 2) {
        const payload = {
          list: sanitizeForFirestore(next),
          deletedIds: arrayUnion(cleanId),
          deletedIdsList: allDeletedList,
          updatedAt: new Date().toISOString(),
        };
        setDoc(doc(db, 'master_catalog', 'lms_announcements'), payload, { merge: true }).catch(() => {});
      }

      return next;
    });
    showSecurityToast('Broadcast post removed');
  }, []);

  useEffect(() => {
    const onRetracted = (event: Event) => {
      const detail = (event as CustomEvent<{ announcementId?: string; tagId?: string }>).detail;
      const annId =
        detail?.announcementId ||
        (detail?.tagId?.startsWith('notif-ann-') ? detail.tagId.replace(/^notif-ann-/, '') : '');
      if (!annId) return;
      addLocalDeletedAnnouncementId(annId);
      try {
        dismissNotificationId(`notif-ann-${annId}`);
      } catch {}
      setAnnouncements((prev) => {
        if (!prev.some((a) => a.id === annId)) return prev;
        const next = prev.filter((a) => a.id !== annId);
        try {
          secureStorage.setItem(STORAGE_KEYS.ANNOUNCEMENTS, JSON.stringify(next));
        } catch {}
        return next;
      });
    };
    window.addEventListener('elevate-announcement-retracted', onRetracted);
    return () => window.removeEventListener('elevate-announcement-retracted', onRetracted);
  }, []);

  const addPersonalNote = (noteData: Omit<PersonalNote, 'id' | 'createdAt'>) => {
    const lecObj = lectures.find((l) => l.id === noteData.lectureId);
    const batchObj = batches.find((b) => b.id === (lecObj?.batchId || activeBatchId));
    const newNote: PersonalNote = {
      ...noteData,
      id: `note_${Date.now()}`,
      createdAt: 'Just now',
      workspaceId: noteData.workspaceId || batchObj?.workspaceId || activeAppInstituteId,
    };
    setPersonalNotes((prev) => [newNote, ...prev]);
  };

  const deletePersonalNote = (id: string) => {
    setPersonalNotes((prev) => prev.filter((n) => n.id !== id));
  };

  // Global Guest Access Configuration (persisted across sessions)
  const [globalGuestAccessMode, setGlobalGuestAccessModeState] = useState<'specific_batches' | 'all_batches' | 'none'>(() => {
    try {
      const saved =
        secureStorage.getItem('ELEVATE_GUEST_ACCESS_MODE') ||
        secureStorage.getItem(STORAGE_KEYS.GUEST_ACCESS_MODE);
      if (saved === 'all_batches' || saved === 'none' || saved === 'specific_batches') {
        return saved;
      }
    } catch {}
    return 'specific_batches';
  });

  const setGlobalGuestAccessMode = async (mode: 'specific_batches' | 'all_batches' | 'none') => {
    setGlobalGuestAccessModeState(mode);
    try {
      secureStorage.setItem('ELEVATE_GUEST_ACCESS_MODE', mode);
      secureStorage.setItem(STORAGE_KEYS.GUEST_ACCESS_MODE, mode);
    } catch {}
    showSecurityToast(
      mode === 'all_batches'
        ? 'Universal Guest Access: All active batches are now open for free guest enrollment.'
        : mode === 'specific_batches'
        ? 'Selective Guest Access: Guests can enroll only in specific batches designated by Master Admin.'
        : 'Strict Roster Mode: Guest enrollment disabled. All batches require Master Admin admission.'
    );
    try {
      const policyRef = doc(db, 'master_catalog', 'lms_guest_policy');
      const nowIso = new Date().toISOString();
      await setDoc(policyRef, { globalGuestAccessMode: mode, updatedAt: nowIso }, { merge: true });
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ guestPolicy: { globalGuestAccessMode: mode, updatedAt: nowIso } }).catch(() => {});
      }
    } catch (policyErr) {
      console.warn('Failed to sync global guest mode to Firestore:', policyErr);
    }
  };

  const isGuestAllowedForBatch = (batchId: string): boolean => {
    const b = batches.find((x) => x.id === batchId);
    if (!b) return false;

    // Rule 0: STRICT ROSTER MODE - Global 'none' disables all guest access
    if (globalGuestAccessMode === 'none') return false;

    // Rule 1: DRAFT LOCK - Unpublished (Draft) batches can NEVER be accessed by guests!
    if (b.isPublished === false) return false;

    // Rule 2: SECRET ROSTER LOCK - Stealth/Private batches can NEVER be accessed by guests!
    if (b.isPrivateRosterOnly === true) return false;

    // Rule 3: Batch-Specific Guest Pass - If batch has allowGuestAccess === true, guests ALWAYS have access!
    if (b.allowGuestAccess === true) return true;

    // Rule 4: Explicit restriction - If batch specifically sets allowGuestAccess === false, guests are locked out
    if (b.allowGuestAccess === false) return false;

    // Rule 5: Fallback to global policy only if individual batch setting is unspecified
    if (globalGuestAccessMode === 'all_batches') return true;
    return false;
  };

  const toggleBatchGuestAccess = async (batchId: string) => {
    const targetBatch = batches.find((b) => b.id === batchId);
    if (!targetBatch) return;
    const nextState = !targetBatch.allowGuestAccess;
    const nowIso = new Date().toISOString();
    const updated = { ...targetBatch, allowGuestAccess: nextState, updatedAt: nowIso };
    setBatches((prev) => {
      const next = prev.map((b) => (b.id === batchId ? updated : b));
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(next));
        secureStorage.setItem('elevatelabs_cloud_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache_time', String(Date.now()));
      } catch {}
      return next;
    });
    showSecurityToast(
      nextState
        ? `Guest access enabled for "${targetBatch.title}". Open to all visitors.`
        : `Guest access restricted for "${targetBatch.title}". Roster admission required.`
    );
    try {
      const batchRef = doc(db, 'batches', batchId);
      await setDoc(batchRef, { allowGuestAccess: nextState, updatedAt: nowIso }, { merge: true });
      touchBatchCatalogBeacon().catch(() => {});
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ catalogMetaUpdatedAt: nowIso }).catch(() => {});
      }
      window.dispatchEvent(new CustomEvent('batch-catalog-updated', { detail: { batchId, updated: { allowGuestAccess: nextState } } }));
    } catch {
      await syncBatchToFirestore(updated).catch(() => {});
    }
  };

  const toggleBatchPrivateRosterOnly = async (batchId: string) => {
    const targetBatch = batches.find((b) => b.id === batchId);
    if (!targetBatch) return;
    const nextState = !targetBatch.isPrivateRosterOnly;
    const nowIso = new Date().toISOString();
    const updated = { ...targetBatch, isPrivateRosterOnly: nextState, updatedAt: nowIso };
    setBatches((prev) => {
      const next = prev.map((b) => (b.id === batchId ? updated : b));
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCHES, JSON.stringify(next));
        secureStorage.setItem('elevatelabs_cloud_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache', JSON.stringify(next));
        secureStorage.setItem('math_mock_batches_cache_time', String(Date.now()));
      } catch {}
      return next;
    });
    showSecurityToast(
      nextState
        ? `"${targetBatch.title}" is now Secret Roster-Exclusive. Completely hidden from catalog and guests.`
        : `"${targetBatch.title}" is now catalog visible according to publish settings.`
    );
    try {
      const batchRef = doc(db, 'batches', batchId);
      await setDoc(batchRef, { isPrivateRosterOnly: nextState, updatedAt: nowIso }, { merge: true });
      touchBatchCatalogBeacon().catch(() => {});
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        cfSavePublicBootstrap({ catalogMetaUpdatedAt: nowIso }).catch(() => {});
      }
      window.dispatchEvent(new CustomEvent('batch-catalog-updated', { detail: { batchId, updated: { isPrivateRosterOnly: nextState } } }));
    } catch {
      await syncBatchToFirestore(updated).catch(() => {});
    }
  };

  // 4. Multi-Factor Batch Enrollment Check (Supports Master Admin, Enrolled Students, and Active Guest Sessions)
  const isEnrolled = (batchId: string): boolean => {
    // 1. Authenticated Master Admin always has preview and authoring rights (verified against Firebase Auth)
    if (isMasterUser(auth.currentUser)) return true;

    // 2. Check if student is explicitly enrolled in the cloud-verified roster
    // (never trust client-side localStorage tampering or guest self-enroll for paid/private batches)
    const isRosterEnrolled = checkPaidStudentWarmBootEnrollment(
      batchId,
      auth.currentUser,
      user,
      enrollments,
      verifiedCloudBatchIdsRef.current
    );

    if (isRosterEnrolled) return true;

    const b = batches.find((x) => x.id === batchId);
    // DRAFT LOCK & SECRET ROSTER LOCK: Non-enrolled users and guests can NEVER access Draft or Secret Private batches!
    if (b && (b.isPublished === false || b.isPrivateRosterOnly === true)) return false;

    // 3. Batches open to guests: If this public batch allows guest access (or global policy allows all), it is open to all visitor & guest accounts!
    if (isGuestAllowedForBatch(batchId)) return true;

    return false;
  };

  isEnrolledRef.current = isEnrolled;
  isGuestAllowedRef.current = isGuestAllowedForBatch;

  const enrollAsGuest = (batchId: string) => {
    const targetBatch = batches.find((b) => b.id === batchId);
    if (!targetBatch) return { success: false, message: 'Batch not found' };

    if (targetBatch.isPublished === false || targetBatch.isPrivateRosterOnly === true) {
      showSecurityToast(`Access Denied: "${targetBatch.title}" is private. Official student roster enrollment is required.`);
      return { success: false, message: 'Batch requires Master Console roster admission.' };
    }

    if (!isGuestAllowedForBatch(batchId)) {
      showSecurityToast(`Access Denied: "${targetBatch.title}" requires official student roster enrollment.`);
      return { success: false, message: 'Batch requires Master Console roster admission.' };
    }

    const updatedBatchIds = Array.from(new Set([...(user.enrolledBatchIds || []), batchId]));
    const updatedUser: User = {
      ...user,
      enrolledBatchIds: updatedBatchIds,
    };
    setUser(updatedUser);
    try {
      secureStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(updatedUser));
    } catch {}

    const guestId = user.id || `guest_${Date.now()}`;
    const guestEnrollment: BatchEnrollment = {
      id: `enr_guest_${batchId}_${guestId}`,
      batchId,
      userId: guestId,
      studentName: user.name && user.name !== 'Master Admin' ? user.name : 'Guest Student',
      studentEmail: user.email || 'guest@elevate.internal',
      enrolledAt: new Date().toISOString().split('T')[0],
      expiresAt: new Date(Date.now() + (targetBatch.validityDays || 365) * 86400000).toISOString().split('T')[0],
      status: 'active',
    };

    setEnrollments((prev) => {
      const exists = prev.some((e) => e.batchId === batchId && e.userId === guestEnrollment.userId);
      return exists ? prev : [...prev, guestEnrollment];
    });

    showSecurityToast(`🎉 Free Guest Access Activated for "${targetBatch.title}"!`);

    fetchBatchTestsFromFirestore(batchId).then((tests) => {
      if (Array.isArray(tests) && tests.length > 0) {
        setBatchTests((prev) => {
          const others = prev.filter((t) => t.batchId !== batchId && !isDeprecatedTest(t));
          const clean = tests.filter((t) => !isDeprecatedTest(t));
          const next = [...others, ...clean];
          try {
            secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
          } catch {}
          return next;
        });
      }
      window.dispatchEvent(new CustomEvent('batch-tests-updated', { detail: { batchId } }));
    }).catch(() => {
      window.dispatchEvent(new CustomEvent('batch-tests-updated', { detail: { batchId } }));
    });

    return { success: true, message: `Successfully enrolled in ${targetBatch.title} as guest.` };
  };

  const enrollInBatch = (batchId: string) => {
    if (isGuestAllowedForBatch(batchId)) {
      enrollAsGuest(batchId);
    } else {
      showSecurityToast('Direct self-enrollment is locked. Access is strictly managed by Master Console on the official batch roster.');
    }
  };

  // 5. Cloud Firestore Backed Student Enrollment
  const enrollStudentByContact = ({
    contact,
    batchId,
    name,
    validityDays = 365,
  }: {
    contact: string;
    batchId: string;
    name?: string;
    validityDays?: number;
  }) => {
    const cleanedContact = contact.trim().toLowerCase();
    const isEmail = cleanedContact.includes('@');
    const isPhone = !isEmail && /^\+?[\d\s-]{7,15}$/.test(cleanedContact);

    if (!isEmail && !isPhone) {
      return { success: false, message: 'Please enter a valid email or phone number.' };
    }

    const targetBatch = batches.find((b) => b.id === batchId);
    const batchTitle = targetBatch?.title || 'Batch';
    rosterLoadedAtRef.current.delete(batchId);

    // 1. Immediate Local State & Student Directory Update
    let student = students.find((s: any) =>
      isEmail ? s.email?.toLowerCase() === cleanedContact : s.phone === cleanedContact
    );

    if (!student) {
      student = {
        id: `usr_${cleanKeyForFirestore(cleanedContact)}`,
        name: name?.trim() || (isEmail ? cleanedContact.split('@')[0] : `Student ${cleanedContact.slice(-4)}`),
        email: isEmail ? cleanedContact : undefined,
        phone: isPhone ? cleanedContact : undefined,
      };
      setStudents((prev: any) => [...prev, student]);
    }

    const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const newEnrollment: BatchEnrollment = {
      id: `${batchId}__${cleanKeyForFirestore(cleanedContact)}`,
      batchId,
      userId: student.id,
      studentName: student.name,
      studentEmail: student.email,
      studentPhone: student.phone,
      enrolledAt: new Date().toISOString().split('T')[0],
      expiresAt,
      status: 'active',
    };

    setEnrollments((prev) => [...prev.filter((e) => e.id !== newEnrollment.id), newEnrollment]);

    setBatches((prev) =>
      prev.map((b) =>
        b.id === batchId ? { ...b, enrolledStudentsCount: (b.enrolledStudentsCount || 0) + 1 } : b
      )
    );

    // 2. Call Cloud Firestore Enrollment Engine (Persists across all devices)
    enrollStudentInFirestore({
      batchId,
      batchTitle,
      contact: cleanedContact,
      name: student.name,
      validityDays,
    }).then((res) => {
      if (res.success) {
        setEnrollments((prev) => {
          const map = new Map(prev.map((e) => [e.id, e]));
          map.set(res.enrollment.id, res.enrollment);
          return Array.from(map.values());
        });
        showSecurityToast(`🎉 Synced ${student.name} to Cloud Firestore.`);
      } else {
        console.warn('Cloud enrollment error:', res.error);
        showSecurityToast(`Warning: Cloud sync error (${res.error || 'Firestore write error'}).`);
      }
    }).catch((err) => {
      console.warn('Cloud enrollment exception:', err);
      showSecurityToast(`Warning: Failed to reach cloud Firestore.`);
    });

    // 3. If currently signed in user matches, grant immediate access without waiting
    if (
      (user.email && isEmail && user.email.toLowerCase() === cleanedContact) ||
      (user.phone && isPhone && user.phone === cleanedContact) ||
      user.id === student.id
    ) {
      setUser((prev) => ({
        ...prev,
        enrolledBatchIds: Array.from(new Set([...(prev.enrolledBatchIds || []), batchId])),
      }));
    }

    return {
      success: true,
      message: `Enrolled ${student.name} successfully into ${batchTitle}! (Valid until ${expiresAt})`,
    };
  };

  const revokeStudentEnrollment = async (userIdOrContact: string, batchId: string) => {
    const cleaned = (userIdOrContact || '').trim().toLowerCase();
    const targetEnr = enrollments.find(
      (e) =>
        e.batchId === batchId &&
        (e.userId === userIdOrContact ||
          e.id === userIdOrContact ||
          (e.studentEmail && e.studentEmail.toLowerCase().trim() === cleaned) ||
          (e.studentPhone && e.studentPhone.trim() === userIdOrContact.trim()))
    );

    const contact = targetEnr?.studentEmail || targetEnr?.studentPhone || userIdOrContact;

    // Purge completely from local enrollments state
    rosterLoadedAtRef.current.delete(batchId);
    setEnrollments((prev) =>
      prev.filter(
        (e) =>
          !(
            e.batchId === batchId &&
            (e.userId === userIdOrContact ||
              e.id === userIdOrContact ||
              (e.studentEmail && e.studentEmail.toLowerCase().trim() === contact.toLowerCase().trim()) ||
              (e.studentPhone && e.studentPhone.trim() === contact.trim()))
          )
      )
    );

    // Decrement batch count in local state
    setBatches((prev) =>
      prev.map((b) => {
        if (b.id === batchId) {
          const currentCount = b.enrolledStudentsCount || 1;
          return { ...b, enrolledStudentsCount: Math.max(0, currentCount - 1) };
        }
        return b;
      })
    );

    // If current user is the revoked student, remove batch from their profile
    if (
      user.id === userIdOrContact ||
      (user.email && user.email.toLowerCase().trim() === contact.toLowerCase().trim()) ||
      (user.phone && user.phone.trim() === contact.trim())
    ) {
      setUser((prev) => ({
        ...prev,
        enrolledBatchIds: (prev.enrolledBatchIds || []).filter((id) => id !== batchId),
      }));
    }

    // Cloud Firestore Revocation
    if (contact) {
      await revokeStudentInFirestore(batchId, contact).catch((err) =>
        console.warn('Failed to revoke in Firestore:', err)
      );
    }
  };

  const getEnrollmentsForBatch = (batchId: string) => {
    return enrollments.filter((e) => e.batchId === batchId && e.status === 'active');
  };

  const activeRosterPromises = useRef<Map<string, Promise<void>>>(new Map());
  const rosterLoadedAtRef = useRef<Map<string, number>>(new Map());
  const ROSTER_TTL_MS = 2 * 60 * 1000;

  const loadRosterForBatch = useCallback(async (batchId: string, forceRefresh = false) => {
    if (!batchId) return;
    if (!forceRefresh) {
      const inFlight = activeRosterPromises.current.get(batchId);
      if (inFlight) return inFlight;
      const lastLoaded = rosterLoadedAtRef.current.get(batchId) || 0;
      if (lastLoaded > 0 && Date.now() - lastLoaded < ROSTER_TTL_MS) {
        return;
      }
    }

    const promise = (async () => {
      try {
        const cloudList = await fetchBatchEnrollmentsFromFirestore(batchId);
        rosterLoadedAtRef.current.set(batchId, Date.now());
        const reportedCount = (cloudList as any)?.totalReported || cloudList.length;

        // Synchronize batch roster without mutating state references if unchanged
        setEnrollments((prev) => {
          const prevForBatch = prev.filter((e) => e.batchId === batchId);
          if (
            prevForBatch.length === cloudList.length &&
            prevForBatch.every(
              (item, idx) =>
                item.id === cloudList[idx]?.id &&
                item.status === cloudList[idx]?.status &&
                item.enrolledAt === cloudList[idx]?.enrolledAt
            )
          ) {
            return prev;
          }
          const others = prev.filter((e) => e.batchId !== batchId);
          return [...others, ...cloudList];
        });

        setBatches((prev) => {
          let changed = false;
          const next = prev.map((b) => {
            if (b.id !== batchId) return b;
            const nextCount = Math.max(b.enrolledStudentsCount || 0, reportedCount);
            if (nextCount === (b.enrolledStudentsCount || 0)) return b;
            changed = true;
            return { ...b, enrolledStudentsCount: nextCount };
          });
          return changed ? next : prev;
        });
      } catch (err) {
        console.warn(`Roster load error for batch ${batchId}:`, err);
      } finally {
        activeRosterPromises.current.delete(batchId);
      }
    })();

    activeRosterPromises.current.set(batchId, promise);
    return promise;
  }, []);

  const searchStudents = (queryStr: string) => {
    if (!queryStr.trim()) return students;
    const q = queryStr.toLowerCase().trim();
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.email && s.email.toLowerCase().includes(q)) ||
        (s.phone && s.phone.includes(q))
    );
  };

  const addTestToBatchCatalog = ({
    testId,
    batchId,
    chapterId,
    title,
    topic,
    difficulty,
    timeLimitMinutes,
    questionCount,
    passingScorePercentage = 40,
    questions,
  }: {
    testId?: string;
    batchId: string;
    chapterId?: string | null;
    title: string;
    topic: string;
    difficulty: 'easy' | 'medium' | 'hard' | 'adaptive';
    timeLimitMinutes: number;
    questionCount: number;
    passingScorePercentage?: number;
    questions?: any[];
  }) => {
    const rawSourceId = testId?.trim() || `btest_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const sourceTestId = getSourceTestId({ id: rawSourceId, batchId });
    const cleanTestId = getBatchScopedTestId(batchId, sourceTestId);
    const chunkId = `chunk_${Math.floor(batchTests.filter((t) => t.batchId === batchId).length / 6) + 1}`;
    const dur = Number(timeLimitMinutes) || 60;
    const cleanTitle = title.trim();

    // Resolve chapter: if explicit chapterId not passed, attach to the first/primary chapter in this batch
    const targetChapter = chapterId
      ? chapters.find((c) => c.id === chapterId && c.batchId === batchId)
      : chapters.find((c) => c.batchId === batchId);
    const resolvedChapterId = targetChapter?.id || chapterId || null;

    // Resolve or synthesize questions so test paper is never empty
    const resolvedQuestions = (questions && Array.isArray(questions) && questions.length > 0)
      ? questions
      : hydrateQuestionsForTest(
          { id: cleanTestId, title: cleanTitle, topic: topic.trim(), difficulty: difficulty as any, questionCount: Number(questionCount) || 20 },
          Number(questionCount) || 20
        );

    const fullTestPaper: any = {
      id: cleanTestId,
      testId: cleanTestId,
      originalTestId: sourceTestId,
      batchId,
      chapterId: resolvedChapterId,
      folderId: resolvedChapterId,
      title: cleanTitle,
      topic: topic.trim(),
      difficulty,
      timeLimitMinutes: dur,
      time: dur,
      durationMinutes: dur,
      questionCount: resolvedQuestions.length,
      questions: resolvedQuestions,
      passingScorePercentage: Number(passingScorePercentage) || 40,
      catalogChunkId: chunkId,
      chunkId,
      chunkEstimatedBytes: 85 * 1024,
      isPublic: true,
      publishedAt: new Date().toISOString(),
    };

    const newTestCard: BatchTestCard = {
      testId: cleanTestId,
      id: cleanTestId,
      originalTestId: sourceTestId,
      batchId,
      chapterId: resolvedChapterId,
      folderId: resolvedChapterId,
      title: cleanTitle,
      topic: topic.trim(),
      difficulty,
      timeLimitMinutes: dur,
      time: dur,
      durationMinutes: dur,
      questionCount: resolvedQuestions.length,
      passingScorePercentage: Number(passingScorePercentage) || 40,
      catalogChunkId: chunkId,
      chunkEstimatedBytes: 85 * 1024,
      publishedAt: new Date().toISOString(),
    };

    setBatchTests((prev) => {
      // Deduplicate: replace any test in this batch with matching cleanTestId OR exact same title
      const filtered = prev.filter(
        (t) =>
          t.batchId !== batchId ||
          (t.testId !== cleanTestId &&
            (t as any).id !== cleanTestId &&
            t.title.trim().toLowerCase() !== cleanTitle.toLowerCase())
      );
      const next = [newTestCard, ...filtered];
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
        secureStorage.setItem(`batch_${batchId}_test_${cleanTestId}`, JSON.stringify(fullTestPaper));
      } catch {}
      return next;
    });

    // Update local chapter state immediately, but persist chapter.testIds & send push only after test catalog/doc are saved
    let updatedChapterToSync: Chapter | null = null;
    if (resolvedChapterId) {
      setChapters((prev) => {
        const next = prev.map((c) => {
          if (c.id !== resolvedChapterId) return c;
          const currentTests = c.testIds || [];
          if (currentTests.includes(cleanTestId)) return c;
          const updated = {
            ...c,
            testIds: [...currentTests, cleanTestId],
            updatedAt: new Date().toISOString(),
          };
          updatedChapterToSync = updated;
          return updated;
        });
        try {
          secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
        } catch {}
        return next;
      });
    }

    Promise.all([
      publishTestToBatchCatalog(batchId, fullTestPaper).catch(() => {}),
      syncBatchTestToFirestore(batchId, fullTestPaper).catch(() => {}),
    ])
      .then(() => {
        if (updatedChapterToSync) {
          syncChapterToFirestore(batchId, updatedChapterToSync).catch(() => {});
        }
        triggerAdminPushBroadcast({
          title: 'New Mock Test Published',
          body: newTestCard.title,
          batchId,
          data: {
            actionTab: 'batches',
            batchId,
            testId: cleanTestId,
            tagId: `notif-btest-${cleanTestId}`,
          },
        }).catch(() => {});
      })
      .catch(() => {});
    window.dispatchEvent(new CustomEvent('batch-tests-updated', { detail: { batchId, testId: cleanTestId } }));
    return {
      success: true,
      message: `Published "${newTestCard.title}" into batch catalog chunk ${chunkId} (Estimated 85 KB bin-packed).`,
    };
  };

  const deleteBatchTest = useCallback((batchId: string, testId: string, testTitle?: string) => {
    const matchingDeletedIds = new Set<string>();
    if (testId) {
      matchingDeletedIds.add(testId);
      if (batchId) {
        matchingDeletedIds.add(getBatchScopedTestId(batchId, testId));
        matchingDeletedIds.add(getSourceTestId({ id: testId, batchId }));
      }
    }

    setBatchTests((prev) => {
      const next = prev.filter((t) => {
        const matchesBatch = !batchId || t.batchId === batchId;
        if (!matchesBatch) return true;
        const tIds = [t.testId, t.id, (t as any).originalTestId].filter(Boolean).map(String);
        const matchesId = tIds.some((id) => matchingDeletedIds.has(id));
        const matchesTitle = testTitle && t.title && t.title.trim().toLowerCase() === testTitle.trim().toLowerCase();
        if (matchesId || matchesTitle) {
          if (t.testId) matchingDeletedIds.add(t.testId);
          if (t.id) matchingDeletedIds.add(t.id);
          return false;
        }
        return true;
      });
      try {
        secureStorage.setItem(STORAGE_KEYS.BATCH_TESTS, JSON.stringify(next));
      } catch {}
      return next;
    });

    setChapters((prev) => {
      const next = prev.map((c) => {
        const matchesBatch = !batchId || c.batchId === batchId;
        if (!matchesBatch || !c.testIds) return c;
        const hasAnyMatching = c.testIds.some((tid) => matchingDeletedIds.has(tid) || tid === testId);
        if (!hasAnyMatching) return c;
        const updated = {
          ...c,
          testIds: c.testIds.filter((tid) => !matchingDeletedIds.has(tid) && tid !== testId),
          updatedAt: new Date().toISOString(),
        };
        syncChapterToFirestore(c.batchId, updated).catch(() => {});
        return updated;
      });
      try {
        secureStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(next));
      } catch {}
      return next;
    });

    const deletedIdsArray = Array.from(matchingDeletedIds);
    const expiresAt = Date.now() + 45_000;
    deletedIdsArray.forEach((id) => pendingDeletedBatchTestIdsRef.current.set(String(id), expiresAt));
    invalidateLocalCurriculumCache(batchId);
    deleteBatchTestFromFirestore(batchId, testId, testTitle, deletedIdsArray)
      .catch(() => {})
      .finally(() => {
        scheduleD1CurriculumSync(batchId, 100);
        window.dispatchEvent(new CustomEvent('batch-tests-updated', { detail: { batchId, testId } }));
      });
  }, [scheduleD1CurriculumSync]);

  const getTestsForBatch = (batchId: string) => {
    return batchTests.filter((t) => t.batchId === batchId && !isDeprecatedTest(t));
  };

  const refreshCloudContent = useCallback(async () => {
    try {
      invalidateLocalCurriculumCache(activeBatchId || undefined);
      const tasks: Promise<any>[] = [
        fetchBatchesFromFirestore({ forceRefresh: true }).then((cloudBatches) => {
          if (cloudBatches && cloudBatches.length > 0) {
            setBatches((prev) => {
              const isFallbackOnly = cloudBatches.length === 1 && cloudBatches[0].id === 'batch_testing_01';
              const hasCustomLocal = prev.some((b) => b.id !== 'batch_testing_01');
              if (isFallbackOnly && hasCustomLocal) return prev;
              return cloudBatches;
            });
          }
        }),
      ];

      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        tasks.push(
          cfFetchPublicBootstrap(true).then((boot) => {
            if (!boot?.announcements || !Array.isArray(boot.announcements.list)) return;
            const deletedSet = new Set([
              ...(boot.announcements.deletedIds || []).map(String),
              ...getLocalDeletedAnnouncementIds(),
            ]);
            (boot.announcements.deletedIds || []).forEach((d) => {
              if (d) addLocalDeletedAnnouncementId(String(d));
            });
            setAnnouncements((prev) => {
              const map = new Map<string, Announcement>();
              boot.announcements.list.forEach((item: Announcement) => {
                if (item?.id && !deletedSet.has(String(item.id))) {
                  map.set(String(item.id), item);
                }
              });
              prev.forEach((item) => {
                const itemId = String(item?.id || '');
                if (
                  itemId.startsWith('live_ann_') &&
                  liveClassesRef.current.some((lc) => `live_ann_${lc.id}` === itemId) &&
                  !map.has(itemId)
                ) {
                  map.set(itemId, item);
                }
              });
              return normalizeAndDeduplicateAnnouncements(Array.from(map.values()), deletedSet);
            });
            window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
          }).catch(() => {})
        );
      }

      if (activeBatchId) {
        tasks.push(loadCurriculumForBatch(activeBatchId, true).catch(() => {}));
      } else {
        // Reconcile enrolled batches against batch_catalog_meta so deleted folders/lectures disappear from Home & Updates
        const enrolledIds = Array.from(
          new Set([
            ...(userRef.current.enrolledBatchIds || []),
            ...batchesRef.current.filter((b) => isEnrolledRef.current(b.id)).map((b) => b.id),
          ])
        ).slice(0, 6);
        if (enrolledIds.length > 0) {
          tasks.push(
            getDoc(doc(db, 'master_catalog', 'batch_catalog_meta'))
              .then((metaSnap) => {
                const data = metaSnap.exists() ? (metaSnap.data() as any) : null;
                return Promise.all(
                  enrolledIds.map(async (bId) => {
                    const key = cleanKeyForFirestore(bId);
                    const serverRev = Math.max(
                      Number(data?.batchRevisions?.[key] || 0),
                      Number(data?.[`batchRevisions.${key}`] || 0)
                    );
                    const localRev = getCachedBatchRevision(bId);
                    if (!serverRev || serverRev > localRev) {
                      invalidateLocalCurriculumCache(bId);
                      if (serverRev) setCachedBatchRevision(bId, serverRev);
                      await loadCurriculumForBatch(bId, true);
                    }
                  })
                );
              })
              .catch(() => {})
          );
        }
      }

      await Promise.allSettled(tasks);
    } catch (err) {
      console.warn('Pull-to-refresh cloud content error:', err);
    }
  }, [activeBatchId, loadCurriculumForBatch]);

  const scopedWatchProgress = useMemo(() => {
    const result: Record<string, WatchProgress> = {};
    Object.entries(watchProgress).forEach(([k, wp]) => {
      if (belongsToInstitute(wp, activeAppInstituteId)) {
        result[k] = wp;
      }
    });
    return result;
  }, [watchProgress, activeAppInstituteId]);

  const scopedPersonalNotes = useMemo(
    () => personalNotes.filter((n) => belongsToInstitute(n, activeAppInstituteId)),
    [personalNotes, activeAppInstituteId]
  );

  const scopedAnnouncements = useMemo(
    () => announcements.filter((a) => belongsToInstitute(a, activeAppInstituteId)),
    [announcements, activeAppInstituteId]
  );

  // Live Classes (Local Server + Cloudflare Durable Objects) — declared after isEnrolled & globalGuestAccessMode
  const [liveClasses, setLiveClasses] = useState<LiveClassSession[]>([]);
  const liveClassesRef = useRef<LiveClassSession[]>(liveClasses);
  liveClassesRef.current = liveClasses;
  const recentStartedSessionsRef = useRef<Map<string, { session: LiveClassSession; expiresAt: number }>>(new Map());
  const recentEndedIdsRef = useRef<Map<string, number>>(new Map());
  const [activeLiveClassId, setActiveLiveClassIdState] = useState<string | null>(null);
  const [isLiveClassMinimized, setIsLiveClassMinimizedState] = useState<boolean>(false);
  const lastLiveExpandAtRef = useRef<number>(0);

  const setIsLiveClassMinimized = useCallback((minimized: boolean) => {
    if (!minimized) {
      lastLiveExpandAtRef.current = Date.now();
    }
    setIsLiveClassMinimizedState(minimized);
  }, []);

  const setActiveLectureId = useCallback(
    (id: string | null) => {
      setActiveLectureIdState(id);
      if (id) {
        // Give preference to the newly started recorded lecture by stopping any active/minimized live class
        setActiveLiveClassIdState(null);
        setIsLiveClassMinimizedState(false);
      }
    },
    []
  );

  const setActiveLiveClassId = useCallback(
    (idOrUpdater: string | null | ((prev: string | null) => string | null)) => {
      setActiveLiveClassIdState((prev) => {
        const next = typeof idOrUpdater === 'function' ? idOrUpdater(prev) : idOrUpdater;
        if (next) {
          lastLiveExpandAtRef.current = Date.now();
          setIsLiveClassMinimizedState(false);
          // Give preference to the newly joined live class by stopping any active/minimized recorded lecture
          setActiveLectureIdState(null);
        }
        return next;
      });
    },
    []
  );
  const notifiedLiveIdsRef = useRef<Set<string>>(new Set());
  const lastLiveRefreshAtRef = useRef<number>(0);
  const inFlightLiveRefreshRef = useRef<Promise<LiveClassSession[]> | null>(null);

  const buildLiveAnnouncement = useCallback(
    (session: LiveClassSession): Announcement => {
      const curBatches = batchesRef.current;
      const curIsEnrolled = isEnrolledRef.current;
      const matchedBatchId = session.batchIds.find((bid) => curIsEnrolled(bid)) || session.batchIds[0];
      const matchedBatch = curBatches.find((b) => b.id === matchedBatchId);
      const fallbackWorkspaceId = getActiveAppInstituteIdOrPrimary();
      return {
        id: `live_ann_${session.id}`,
        title: `🔴 LIVE NOW: ${session.title}`,
        message: `${session.instructorName} is live right now in ${matchedBatch?.title || 'your batch'}. Tap the Live Banner to join!`,
        date: session.startedAt || new Date().toISOString(),
        createdAt: session.startedAt ? Date.parse(session.startedAt) || Date.now() : Date.now(),
        batchId: matchedBatchId,
        workspaceId: matchedBatch?.workspaceId || fallbackWorkspaceId,
        isImportant: true,
        themeColor: 'rose',
      };
    },
    []
  );

  const emitNotificationsUpdated = useCallback(() => {
    try {
      window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
    } catch {}
  }, []);

  const refreshLiveClasses = useCallback(
    async (force = false, bypassEdge = false): Promise<LiveClassSession[]> => {
      const now = Date.now();
      if (!force && lastLiveRefreshAtRef.current > 0 && now - lastLiveRefreshAtRef.current < 20_000) {
        return liveClassesRef.current;
      }
      if (!bypassEdge && inFlightLiveRefreshRef.current) {
        return inFlightLiveRefreshRef.current;
      }

      const run = (async (): Promise<LiveClassSession[]> => {
        try {
          lastLiveRefreshAtRef.current = Date.now();
          const curUser = userRef.current;
          const curBatches = batchesRef.current;
          const curIsEnrolled = isEnrolledRef.current;
          const effectiveRole =
            isMasterUser(auth.currentUser) || curUser.role === 'admin' || (curUser as any)?.role === 'teacher'
              ? 'admin'
              : 'student';
          const enrolledSet = new Set<string>(curUser.enrolledBatchIds || []);
          for (const b of curBatches) {
            if (curIsEnrolled(b.id) || isGuestAllowedRef.current(b.id)) {
              enrolledSet.add(b.id);
            }
          }
          const idToken =
            auth.currentUser && !auth.currentUser.isAnonymous
              ? await auth.currentUser.getIdToken().catch(() => null)
              : null;
          const sortedIds = Array.from(enrolledSet).sort().join(',');
          const batchParam = encodeURIComponent(sortedIds);
          const instituteId = encodeURIComponent(getActiveAppInstituteIdOrPrimary());
          const freshQs = bypassEdge ? `&fresh=1&_t=${Date.now()}` : '';
          const res = await fetch(
            `${getLiveApiBaseUrl()}/api/live/active?instituteId=${instituteId}&role=${effectiveRole}&batchIds=${batchParam}${freshQs}`,
            {
              cache: 'no-store',
              headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
            }
          );
          if (!res.ok) return liveClassesRef.current;
          const data = await res.json();
          const rawFetched: LiveClassSession[] = Array.isArray(data.liveClasses) ? data.liveClasses : [];

          // Protect recently started/ended live sessions against stale Edge/HTTP caches
          const checkNow = Date.now();
          for (const [id, expiry] of recentEndedIdsRef.current.entries()) {
            if (expiry <= checkNow) recentEndedIdsRef.current.delete(id);
          }
          const fetchedIds = new Set(rawFetched.map((lc) => lc.id));
          const merged: LiveClassSession[] = rawFetched.filter(
            (lc) => !recentEndedIdsRef.current.has(lc.id)
          );
          for (const [id, entry] of recentStartedSessionsRef.current.entries()) {
            if (entry.expiresAt <= checkNow || fetchedIds.has(id)) {
              recentStartedSessionsRef.current.delete(id);
            } else {
              merged.unshift(entry.session);
            }
          }

          liveClassesRef.current = merged;
          setLiveClasses(merged);

          const activeLiveAnnIds = new Set(merged.map((lc) => `live_ann_${lc.id}`));
          let announcementsChanged = false;
          setAnnouncements((prev) => {
            const cleaned = prev.filter((a) => !a.id.startsWith('live_ann_') || activeLiveAnnIds.has(a.id));
            const toAdd: Announcement[] = [];
            for (const lc of merged) {
              const annId = `live_ann_${lc.id}`;
              if (!notifiedLiveIdsRef.current.has(lc.id)) {
                notifiedLiveIdsRef.current.add(lc.id);
              }
              if (!cleaned.some((a) => a.id === annId)) {
                toAdd.push(buildLiveAnnouncement(lc));
              }
            }
            if (toAdd.length > 0 || cleaned.length !== prev.length) {
              announcementsChanged = true;
              return toAdd.length > 0 ? [...toAdd, ...cleaned] : cleaned;
            }
            return prev;
          });
          if (announcementsChanged) {
            emitNotificationsUpdated();
          }
          return merged;
        } catch {
          // Server may be offline in static mode
          return liveClassesRef.current;
        } finally {
          inFlightLiveRefreshRef.current = null;
        }
      })();

      inFlightLiveRefreshRef.current = run;
      return run;
    },
    [buildLiveAnnouncement, emitNotificationsUpdated]
  );

  const hasActiveLiveClass = liveClasses.length > 0;

  // Shared optimistic live-session + announcement state sync (zero-delay UI for Admin & Student WS)
  const upsertLiveSessionLocally = useCallback(
    (session: LiveClassSession) => {
      if (!session?.id) return;
      recentEndedIdsRef.current.delete(session.id);
      recentStartedSessionsRef.current.set(session.id, {
        session,
        expiresAt: Date.now() + 30_000,
      });
      setLiveClasses((prev) => [session, ...prev.filter((item) => item.id !== session.id)]);
      const ann = buildLiveAnnouncement(session);
      setAnnouncements((prev) => {
        if (prev.some((a) => a.id === ann.id)) return prev;
        return [ann, ...prev];
      });
      emitNotificationsUpdated();
    },
    [buildLiveAnnouncement, emitNotificationsUpdated]
  );

  const removeLiveSessionLocally = useCallback(
    (liveClassId: string) => {
      if (!liveClassId) return;
      recentStartedSessionsRef.current.delete(liveClassId);
      recentEndedIdsRef.current.set(liveClassId, Date.now() + 30_000);
      setLiveClasses((prev) => prev.filter((item) => item.id !== liveClassId));
      const annId = `live_ann_${liveClassId}`;
      setAnnouncements((prev) => prev.filter((a) => a.id !== annId));
      emitNotificationsUpdated();
    },
    [emitNotificationsUpdated]
  );

  useEffect(() => {
    let isMounted = true;
    const LIVE_POLL_INTERVAL_MS = 600_000;
    const POLL_COORD_KEY = 'elevate_live_poll_last_ts';
    let lastResumeSyncAt = 0;

    const initialFetchTimer = setTimeout(() => {
      if (!isMounted) return;
      try {
        localStorage.setItem(POLL_COORD_KEY, String(Date.now()));
      } catch {}
      void refreshLiveClasses(true, false);
    }, 350);

    const timer = setInterval(() => {
      if (hasActiveLiveClass) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const lastRaw = localStorage.getItem(POLL_COORD_KEY);
        if (lastRaw && Date.now() - Number(lastRaw) < LIVE_POLL_INTERVAL_MS - 15_000) {
          return;
        }
        localStorage.setItem(POLL_COORD_KEY, String(Date.now()));
      } catch {}
      void refreshLiveClasses(true, false);
    }, LIVE_POLL_INTERVAL_MS);

    const triggerResumeSync = () => {
      if (!isMounted) return;
      const now = Date.now();
      if (now - lastResumeSyncAt < 30_000) return;
      lastResumeSyncAt = now;
      void refreshLiveClasses(true, false);
    };

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        triggerResumeSync();
      }
    };

    const onWindowFocus = () => {
      triggerResumeSync();
    };

    const onFcmForeground = (event: Event) => {
      const detail = (event as CustomEvent<any>)?.detail || {};
      const data = detail?.data || {};
      const title = String(detail?.notification?.title || detail?.title || data?.title || '');
      const body = String(detail?.notification?.body || detail?.body || data?.body || '');
      const batchId = data?.batchId || data?.targetBatchId;
      const liveClassId =
        data?.liveClassId ||
        (typeof data?.tagId === 'string' && data.tagId.includes('live_ann_')
          ? data.tagId.replace(/^.*live_ann_/, '')
          : undefined);
      const isLivePush = Boolean(liveClassId || data?.actionTab === 'live-classes');

      void refreshLiveClasses(true, true).then((sessions) => {
        if (!isMounted) return;
        const matchedSession =
          (liveClassId ? sessions.find((s) => s.id === liveClassId) : undefined) ||
          (isLivePush && batchId ? sessions.find((s) => s.batchIds?.includes(String(batchId))) : undefined) ||
          (isLivePush ? sessions[0] : undefined);

        if (title) {
          window.dispatchEvent(
            new CustomEvent('elevate-inapp-notification', {
              detail: {
                id: data?.tagId || `fcm_${Date.now()}`,
                title,
                body,
                category: data?.lectureId ? 'lecture' : data?.testId ? 'test' : 'post',
                isLive: isLivePush,
                targetLiveClassId: matchedSession?.id || liveClassId,
                targetBatchId: batchId ? String(batchId) : undefined,
                targetChapterId: data?.chapterId || data?.targetChapterId || null,
                targetLectureId: data?.lectureId || data?.targetLectureId,
                targetTestId: data?.testId || data?.targetTestId,
                actionLabel: isLivePush
                  ? 'Join Live'
                  : data?.lectureId
                  ? 'Watch Video'
                  : data?.testId
                  ? 'Take Test'
                  : batchId
                  ? 'Open Batch'
                  : 'View',
              },
            })
          );
        }
      });

      if (batchId) {
        invalidateLocalCurriculumCache(String(batchId));
        void loadCurriculumForBatch(String(batchId), true);
      }
      if (isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && isCloudflareApiConfigured()) {
        void cfFetchPublicBootstrap(true)
          .then((boot) => {
            if (!boot?.announcements || !Array.isArray(boot.announcements.list)) return;
            const deletedSet = new Set([
              ...(boot.announcements.deletedIds || []).map(String),
              ...getLocalDeletedAnnouncementIds(),
            ]);
            setAnnouncements((prev) => {
              const map = new Map<string, Announcement>();
              boot.announcements.list.forEach((item: Announcement) => {
                if (item?.id && !deletedSet.has(String(item.id))) {
                  map.set(String(item.id), item);
                }
              });
              prev.forEach((item) => {
                const itemId = String(item?.id || '');
                if (
                  itemId.startsWith('live_ann_') &&
                  liveClassesRef.current.some((lc) => `live_ann_${lc.id}` === itemId) &&
                  !map.has(itemId)
                ) {
                  map.set(itemId, item);
                }
              });
              return normalizeAndDeduplicateAnnouncements(Array.from(map.values()), deletedSet);
            });
            emitNotificationsUpdated();
          })
          .catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('elevate-fcm-foreground', onFcmForeground);

    let capAppListenerPromise: Promise<{ remove: () => Promise<void> }> | null = null;
    if (Capacitor.isNativePlatform()) {
      capAppListenerPromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          triggerResumeSync();
        }
      });
    }

    return () => {
      isMounted = false;
      clearTimeout(initialFetchTimer);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('elevate-fcm-foreground', onFcmForeground);
      if (capAppListenerPromise) {
        capAppListenerPromise.then((h) => h.remove()).catch(() => {});
      }
    };
  }, [refreshLiveClasses, hasActiveLiveClass, user.id, user.role, loadCurriculumForBatch, emitNotificationsUpdated]);

  // Connect persistent LIVE_DIRECTORY Durable Object WebSocket only when a live class is
  // actively running (or user is admin/teacher/master) to eliminate thousands of idle DO connections/day.
  useEffect(() => {
    const isStaff = isMasterUser(auth.currentUser) || user.role === 'admin' || (user as any)?.role === 'teacher';
    const connectWsIfLiveActive = isStaff || liveClasses.length > 0;
    if (!connectWsIfLiveActive) return;

    let ws: WebSocket | null = null;
    let isMounted = true;

    const connectWs = async () => {
      try {
        const idToken =
          auth.currentUser && !auth.currentUser.isAnonymous
            ? await auth.currentUser.getIdToken().catch(() => null)
            : null;
        if (!isMounted) return;
        ws = new WebSocket(
          getLiveWsUrl({
            instituteId: getActiveAppInstituteIdOrPrimary(),
            token: idToken || undefined,
          })
        );
        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (payload.type === 'live_class_started') {
              const lc = payload.liveClass as LiveClassSession | undefined;
              const isStaffCur =
                isMasterUser(auth.currentUser) ||
                userRef.current.role === 'admin' ||
                (userRef.current as any)?.role === 'teacher';
              if (lc && (isStaffCur || lc.batchIds.some((b) => isEnrolledRef.current(b)))) {
                upsertLiveSessionLocally(lc);
                showSecurityToast(`🔴 LIVE CLASS STARTED: ${lc.title}`);
              } else if (!lc) {
                void refreshLiveClasses(true);
              }
            } else if (payload.type === 'live_class_ended') {
              if (payload.liveClassId) {
                removeLiveSessionLocally(String(payload.liveClassId));
              } else {
                void refreshLiveClasses(true);
              }
              setActiveLiveClassId((prev) => (prev === payload.liveClassId ? null : prev));
            }
          } catch {}
        };
      } catch {}
    };

    const wsSettleTimer = setTimeout(() => {
      if (isMounted) void connectWs();
    }, 1500);

    return () => {
      isMounted = false;
      clearTimeout(wsSettleTimer);
      if (ws && ws.readyState <= 1) ws.close();
    };
  }, [refreshLiveClasses, liveClasses.length, user.id, user.role, upsertLiveSessionLocally, removeLiveSessionLocally]);

  const startLiveClass = async (params: {
    title: string;
    description: string;
    youtubeUrl: string;
    batchIds: string[];
    instructorName: string;
    autoSaveAsLecture?: boolean;
    targetChapterIds?: Record<string, string>;
  }) => {
    try {
      const idToken =
        auth.currentUser && !auth.currentUser.isAnonymous
          ? await auth.currentUser.getIdToken().catch(() => null)
          : null;
      if (!idToken) {
        return { success: false, error: 'Sign in required to start a live class.' };
      }
      const { encryptLiveVideoPayload } = await import('./security');
      const encryptedPayload = await encryptLiveVideoPayload(params.youtubeUrl);
      const res = await fetch(`${getLiveApiBaseUrl()}/api/live/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          title: params.title,
          description: params.description,
          batchIds: params.batchIds,
          instructorName: params.instructorName,
          autoSaveAsLecture: params.autoSaveAsLecture,
          targetChapterIds: params.targetChapterIds,
          encryptedPayload,
          instituteId: getActiveAppInstituteIdOrPrimary(),
        }),
      });
      const rawText = await res.text().catch(() => '');
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = null;
      }
      if (!res.ok) {
        if (res.status === 429 || rawText.includes('1027')) {
          return {
            success: false,
            error:
              'Cloudflare Worker daily limit (Error 1027 / HTTP 429) reached for today. Resets at 00:00 UTC (5:30 AM IST), or upgrade Cloudflare Workers Paid.',
          };
        }
        return {
          success: false,
          error: data?.error || `Live server error (HTTP ${res.status})${rawText ? `: ${rawText.slice(0, 120)}` : ''}`,
        };
      }
      if (!data) {
        return { success: false, error: 'Invalid response from live server.' };
      }
      if (data.liveClass) {
        upsertLiveSessionLocally(data.liveClass as LiveClassSession);
      } else {
        await refreshLiveClasses(true);
      }
      const targetBatches = Array.isArray(params.batchIds) && params.batchIds.length > 0 ? params.batchIds : undefined;
      const liveId = data?.liveClass?.id;
      triggerAdminPushBroadcast({
        title: `🔴 LIVE NOW: ${params.title}`,
        body: params.description || `${params.instructorName || 'Faculty'} started a live class.`,
        batchId: targetBatches?.[0],
        batchIds: targetBatches,
        data: {
          actionTab: 'live-classes',
          ...(liveId ? { liveClassId: String(liveId) } : {}),
          ...(targetBatches?.[0] ? { batchId: targetBatches[0] } : {}),
          ...(liveId ? { tagId: `notif-ann-live_ann_${liveId}` } : {}),
        },
      }).catch(() => {});
      return { success: true, liveClass: data.liveClass as LiveClassSession };
    } catch (err: any) {
      // Recover gracefully if server started the stream (e.g. mobile network switch or response header error)
      try {
        const baseUrl = getLiveApiBaseUrl();
        const idToken =
          auth.currentUser && !auth.currentUser.isAnonymous
            ? await auth.currentUser.getIdToken().catch(() => null)
            : null;
        const verifyRes = await fetch(
          `${baseUrl}/api/live/active?instituteId=${encodeURIComponent(getActiveAppInstituteIdOrPrimary())}&role=admin&batchIds=`,
          { headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined }
        ).catch(() => null);
        if (verifyRes && verifyRes.ok) {
          const verifyJson = await verifyRes.json().catch(() => ({}));
          const activeList: LiveClassSession[] = Array.isArray(verifyJson?.liveClasses) ? verifyJson.liveClasses : [];
          const startedMatch = activeList.find(
            (lc) => lc.isLive && lc.title.trim() === params.title.trim()
          );
          if (startedMatch) {
            upsertLiveSessionLocally(startedMatch);
            const targetBatches = Array.isArray(params.batchIds) && params.batchIds.length > 0 ? params.batchIds : undefined;
            triggerAdminPushBroadcast({
              title: `🔴 LIVE NOW: ${params.title}`,
              body: params.description || `${params.instructorName || 'Faculty'} started a live class.`,
              batchId: targetBatches?.[0],
              batchIds: targetBatches,
              data: {
                actionTab: 'live-classes',
                liveClassId: startedMatch.id,
                ...(targetBatches?.[0] ? { batchId: targetBatches[0] } : {}),
                tagId: `notif-ann-live_ann_${startedMatch.id}`,
              },
            }).catch(() => {});
            return { success: true, liveClass: startedMatch };
          }
        }
      } catch {}
      const base = getLiveApiBaseUrl() || 'localhost:3000';
      return {
        success: false,
        error: `Live server unreachable (${base})${err?.message ? `: ${err.message}` : '.'}`,
      };
    }
  };

  const stopLiveClass = async (liveClassId: string) => {
    const targetLiveClass = liveClasses.find((lc) => lc.id === liveClassId);
    try {
      const idToken =
        auth.currentUser && !auth.currentUser.isAnonymous
          ? await auth.currentUser.getIdToken().catch(() => null)
          : null;
      if (!idToken) return false;
      const res = await fetch(`${getLiveApiBaseUrl()}/api/live/stop`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          liveClassId,
          instituteId: getActiveAppInstituteIdOrPrimary(),
        }),
      });
      if (res.ok) {
        if (
          targetLiveClass &&
          targetLiveClass.autoSaveAsLecture !== false &&
          (user.role === 'admin' || isMasterUser(auth.currentUser))
        ) {
          const startedMs = Date.parse(targetLiveClass.startedAt);
          const durationMinutes = Number.isFinite(startedMs)
            ? Math.max(1, Math.round((Date.now() - startedMs) / 60000))
            : 1;
          const savedTargetNames: string[] = [];

          for (const batchId of targetLiveClass.batchIds) {
            const currentLecs = lecturesRef.current;
            const currentChaps = chaptersRef.current;
            const alreadySaved = currentLecs.some(
              (l) =>
                l.batchId === batchId &&
                (l.sourceLiveClassId === targetLiveClass.id ||
                  (l.encryptedVideoId === targetLiveClass.encryptedVideoId &&
                    Date.parse(l.createdAt) >= (Number.isFinite(startedMs) ? startedMs - 60000 : 0)))
            );
            if (alreadySaved) continue;

            const preferredChapterId = targetLiveClass.targetChapterIds?.[batchId];
            let targetChapter =
              (preferredChapterId
                ? currentChaps.find((c) => c.id === preferredChapterId && c.batchId === batchId)
                : undefined) ||
              currentChaps.find(
                (c) => c.batchId === batchId && /^(recorded\s+)?live\s+classes$/i.test(c.title.trim())
              );

            if (!targetChapter) {
              targetChapter = addFolder({
                batchId,
                title: 'Recorded Live Classes',
                description: 'Auto-saved recordings from Live Classes',
              });
            }

            const order =
              currentLecs.filter((l) => l.batchId === batchId && l.chapterId === targetChapter!.id).length + 1;

            const rawLiveThumb = (targetLiveClass.thumbnailUrl || '').trim();
            const isEphemeralThumb = !rawLiveThumb || rawLiveThumb.includes('/api/live/');
            const permanentThumbUrl =
              isEphemeralThumb && targetLiveClass.encryptedVideoId
                ? `${getLiveApiBaseUrl()}/api/live/thumb?t=${encodeURIComponent(targetLiveClass.encryptedVideoId)}`
                : rawLiveThumb.startsWith('/')
                ? `${getLiveApiBaseUrl()}${rawLiveThumb}`
                : rawLiveThumb;

            addLecture({
              batchId,
              subjectId: targetChapter.subjectId || 'sub_general',
              chapterId: targetChapter.id,
              title: targetLiveClass.title,
              description: targetLiveClass.description || 'Recorded Live Class Session',
              durationMinutes,
              videoSourceType: 'youtube',
              encryptedVideoId: targetLiveClass.encryptedVideoId,
              thumbnailUrl: permanentThumbUrl,
              order,
              isFreePreview: false,
              pdfNotes: [],
              sourceLiveClassId: targetLiveClass.id,
              faculty: {
                name: targetLiveClass.instructorName || 'Elevate Labs Faculty',
                designation: 'Live Faculty',
                avatarUrl: '',
              },
            });

            const batchTitle = batches.find((b) => b.id === batchId)?.title || batchId;
            savedTargetNames.push(`${batchTitle} / ${targetChapter.title}`);
          }

          if (savedTargetNames.length > 0) {
            showSecurityToast(`Live class ended and saved as a lecture in ${savedTargetNames.join(', ')}.`);
          }
        }

        removeLiveSessionLocally(liveClassId);
        if (activeLiveClassId === liveClassId) setActiveLiveClassId(null);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  return (
    <AppContext.Provider
      value={{
        user,
        setUser,
        toggleRole,
        theme,
        toggleTheme,
        batches,
        addBatch,
        updateBatch,
        deleteBatch,
        subjects,
        addSubject,
        chapters,
        addChapter,
        updateChapter,
        deleteChapter,
        addFolder,
        addPdfNoteToChapter,
        deletePdfNoteFromChapter,
        toggleTestInChapter,
        getBreadcrumbs,
        getSubfolders,
        lectures,
        addLecture,
        updateLecture,
        deleteLecture,
        watchProgress: scopedWatchProgress,
        updateWatchProgress,
        announcements: scopedAnnouncements,
        addAnnouncement,
        updateAnnouncement,
        deleteAnnouncement,
        hasMoreAnnouncementBuckets,
        isLoadingMoreAnnouncements,
        loadOlderAnnouncements,
        personalNotes: scopedPersonalNotes,
        addPersonalNote,
        deletePersonalNote,
        activeBatchId,
        setActiveBatchId,
        refreshCloudContent,
        activeLectureId,
        setActiveLectureId,
        isBatchesHydrating,
        securityToast,
        showSecurityToast,
        isEnrolled,
        enrollInBatch,
        enrollAsGuest,
        isGuestAllowedForBatch,
        toggleBatchGuestAccess,
        toggleBatchPrivateRosterOnly,
        globalGuestAccessMode,
        setGlobalGuestAccessMode,
        students,
        enrollments,
        batchTests,
        enrollStudentByContact,
        revokeStudentEnrollment,
        getEnrollmentsForBatch,
        loadRosterForBatch,
        loadCurriculumForBatch,
        applyBatchCurriculumSnapshot,
        searchStudents,
        addTestToBatchCatalog,
        deleteBatchTest,
        getTestsForBatch,
        securitySettings,
        updateSecuritySettings,
        studentFeatureAccess,
        updateStudentFeatureAccess,
        liveClasses,
        activeLiveClassId,
        setActiveLiveClassId,
        isLiveClassMinimized,
        setIsLiveClassMinimized,
        lastLiveExpandAtRef,
        startLiveClass,
        stopLiveClass,
        refreshLiveClasses,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

export const LmsProvider = AppProvider;
