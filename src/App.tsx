import React, { useState, useEffect, useCallback, useRef, useMemo, Suspense, lazy, startTransition } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { 
  onAuthStateChanged, 
  signInWithGoogle, 
  signOutUser, 
  saveTestToFirestore, 
  saveAttemptToFirestore,
  syncLeaderboardEntry,
  deleteTestFromFirestore, 
  unmarkDeletedTestInFirestore,
  syncUserProfile,
  checkRedirectResult,
  auth,
  db,
  resetGlobalQuotaExceeded,
  checkAndResetQuotaOnNewDay,
  syncStatsRollupToFirestore,
  syncTestHistoriesToFirestore,
  fetchTestsFromFirestore,
  fetchUserAttemptsFromFirestore,
  getCachedFullTest
} from './lib/firebase';
import { doc } from 'firebase/firestore';
import {
  enforceDeviceLock,
  getOrCreateDeviceId,
  resolveDeviceSecurityMetadata,
  getVerifiedDeviceCache,
  clearVerifiedDeviceCache,
  type DeviceLockStatus,
} from './lib/deviceAuthService';
import { DeviceLockedModal } from './components/auth/DeviceLockedModal';
import { NativeAppOnlyGuard } from './components/auth/NativeAppOnlyGuard';
import { InstitutePortalGate } from './components/auth/InstitutePortalGate';
import { InstituteAppStorePage } from './components/storefront/InstituteAppStorePage';
import { checkPlatformAccess, isLocalhostBrowser } from './lib/platformSecurityGuard';
import {
  computePaperStructureSignature,
  doesAttemptBelongToTestPaper,
  getBatchScopedTestId,
  getSourceTestId,
  getStrictLeaderboardId,
  getTestHistoryStorageKey,
  regradeAttemptFromRevisedTest,
  resolveTestPaperVersion,
} from './utils/testIdentity';
import { syncHub } from './lib/syncEngine';
import { smartCoordinator } from './lib/smartLocalCoordinator';
import { optimizeTestForFirestore } from './lib/imageOptimization';
import { clearAllNotesFromIDB } from './lib/idbNotes';
import { 
  isMasterUser, 
  isGuestUser,
  isMasterTest,
  isRemedialTest,
  getAssignedRemedialTestsForStudent,
  markRemedialTestCompleted, 
  mergePublishedMasterTests,
  fetchPublishedMasterTestsFromCloud,
  subscribeToPublishedMasterTests,
  fetchCloudAssignedRemedialTests,
  subscribeToAssignedRemedialTests,
  publishMasterTest,
  unpublishMasterTest,
  publishTestToBatchCatalog,
} from './lib/masterAccount';
import {
  fetchMasterWorkspacesFromCloud,
  subscribeToMasterWorkspaces,
  getActiveWorkspaceForUser,
  syncWorkspaceTestToCloud,
  fetchWorkspaceTestsForUser,
  PRIMARY_WORKSPACE_ID,
  isMasterWorkspaceMember,
  getSelectedAppInstituteId,
  setSelectedAppInstituteId,
  getAppInstituteGuestMode,
  setAppInstituteGuestMode,
  getWorkspaceById,
  isEmailAllowedForIosPwa,
  APP_INSTITUTE_CHANGED_EVENT,
  belongsToInstitute,
  getActiveAppInstituteIdOrPrimary,
} from './lib/masterWorkspace';
import { syncBatchTestToFirestore, touchBatchCatalogBeacon, fetchBatchesFromFirestore, fetchBatchTestsFromFirestore } from './lib/batchCloudSync';
import { dispatchSharedYouTubePayload, getPendingStudioDraft } from './lms/youtubeStudioBridge';
import { listenerManager } from './lib/listenerManager';
import { initNativeHardwareIntegration, syncNativeStatusBarTheme, getIsNativePlaybackPlaying, enterNativePip, exitNativeApp, isNativeAndroid } from './lib/nativeHardwareBridge';
import { triggerBack } from './hooks/useBackNavigation';
import { TestDetailModal } from './components/TestDetailModal';
import type { User } from 'firebase/auth';
import { normalizeQuestions, type ActiveTab, type MathTest, type TestAttempt, type ActiveTestSession, type UserProfile, type TestHistoryEntry } from './types';
import { triggerBlobDownload } from './lib/omrPrintDownload';
import { Bot, Sparkles, Share2, Play, Pause, X, Layers, BookOpen, CheckCircle2, BarChart3, Home, TrendingUp } from 'lucide-react';
import { decodeTestFromShareUrl } from './utils/shareUtils';
import { parseTestFromText, formatTestToText, isJsonFormat } from './utils/testFormatConverter';
import { 
  studioBackdropVariants, 
  studioModalVariants, 
  studioDrawerRightVariants,
  androidBackdropVariants,
  androidDrawerRightVariants,
  gpuAcceleratedStyle, 
  gpuTransformStyle,
  runViewTransition
} from './lib/animationConfig';
import { startUiTransition, endUiTransition } from './lib/uiPerfTelemetry';
import { SAMPLE_MATH_TESTS } from './data/sampleTests';
import {
  loadScopedTests,
  saveScopedTests,
  getScopedStorageKeys,
  markTestAsDeletedInScopedStorage,
  unmarkTestAsDeletedInScopedStorage,
  loadScopedAttempts,
  saveScopedAttempts,
  pruneAttemptsToFirstAndLast,
  isAttemptOmrMode,
  loadScopedActiveSession,
  loadAllScopedActiveSessions,
  saveScopedActiveSession,
  clearScopedActiveSession,
  getCachedAuthUser,
  setCachedAuthUser,
  loadFullTestOnDemand,
  getAllDeletedTestIds,
  getGuestDataSummary,
  isUserPersonalTest,
  type CachedAuthUser,
  type GuestDataSummary
} from './lib/storage';

// Subcomponents (Primary views eager; heavy workspaces code-split for instant startup & transitions)
import { Navbar } from './components/Navbar';
import { TestList } from './components/TestList';
import { ResumeTestModal } from './components/ResumeTestModal';
import { SettingsModal } from './components/SettingsModal';
import { InstallAppModal } from './components/InstallAppModal';
import { GuestMigrationModal } from './components/auth/GuestMigrationModal';
import { WelcomeSplash } from './components/WelcomeSplash';
import { BatchDetailView } from './components/lms/batches/BatchDetailView';
import { CloakedVideoPlayer } from './components/lms/player/CloakedVideoPlayer';
import { GlobalPersistentPlayer, type PersistentPlaybackData } from './components/lms/player/GlobalPersistentPlayer';
import { PullToRefreshWrapper } from './components/ui/PullToRefreshWrapper';
import { StudioPageLoader } from './components/ui/StudioPageLoader';

const TestRunner = lazy(() => import('./components/TestRunner').then((m) => ({ default: m.TestRunner })));
const TestResultView = lazy(() => import('./components/TestResultView').then((m) => ({ default: m.TestResultView })));
const TestEditor = lazy(() => import('./components/TestEditor').then((m) => ({ default: m.TestEditor })));
const CustomTestBuilder = lazy(() => import('./components/CustomTestBuilder').then((m) => ({ default: m.CustomTestBuilder })));
const OmrExamStudio = lazy(() => import('./components/OmrExamStudio').then((m) => ({ default: m.OmrExamStudio })));
const PerformanceAnalytics = lazy(() => import('./components/PerformanceAnalytics').then((m) => ({ default: m.PerformanceAnalytics })));
const GeminiChatbotView = lazy(() => import('./components/GeminiChatbotView').then((m) => ({ default: m.GeminiChatbotView })));
const NotesStudio = lazy(() => import('./components/notesStudio/NotesStudio').then((m) => ({ default: m.NotesStudio })));
const BulkPrintStudio = lazy(() => import('./components/BulkPrintStudio').then((m) => ({ default: m.BulkPrintStudio })));
const MasterConsoleView = lazy(() => import('./components/MasterConsoleView').then((m) => ({ default: m.MasterConsoleView })));
const BatchAdminStudio = lazy(() => import('./components/lms/BatchAdminStudio').then((m) => ({ default: m.BatchAdminStudio })));
const LiveClassRoom = lazy(() => import('./components/lms/live/LiveClassRoom').then((m) => ({ default: m.LiveClassRoom })));
const LiveClassManagerPanel = lazy(() => import('./components/lms/live/LiveClassManagerPanel').then((m) => ({ default: m.LiveClassManagerPanel })));

const PersistentLiveClassHost: React.FC<{
  activeTab: string;
  isInsideBatch: boolean;
  onCloseBatchPlayback?: () => void;
  onLiveRoomActiveChange?: (active: boolean) => void;
}> = ({ activeTab, isInsideBatch, onCloseBatchPlayback, onLiveRoomActiveChange }) => {
  const {
    liveClasses,
    activeLiveClassId,
    setActiveLiveClassId,
    isLiveClassMinimized,
    setIsLiveClassMinimized,
    lastLiveExpandAtRef,
  } = useApp();
  const activeLive = liveClasses.find((lc) => lc.id === activeLiveClassId);
  const prevTabRef = useRef(activeTab);

  // Sync global live room expanded state across all tabs
  useEffect(() => {
    onLiveRoomActiveChange?.(Boolean(activeLive && !isLiveClassMinimized));
    return () => {
      onLiveRoomActiveChange?.(false);
    };
  }, [activeLive, isLiveClassMinimized, onLiveRoomActiveChange]);

  // Close batch video miniplayer whenever a live class is opened
  useEffect(() => {
    if (activeLiveClassId) {
      onCloseBatchPlayback?.();
    }
  }, [activeLiveClassId, onCloseBatchPlayback]);

  // Close live class (including minimized live strip) whenever a batch video starts
  useEffect(() => {
    const handleCloseLive = () => {
      setActiveLiveClassId(null);
      setIsLiveClassMinimized(false);
    };
    window.addEventListener('elevate:close-live-class', handleCloseLive);
    return () => window.removeEventListener('elevate:close-live-class', handleCloseLive);
  }, [setActiveLiveClassId, setIsLiveClassMinimized]);

  useEffect(() => {
    if (prevTabRef.current !== activeTab) {
      prevTabRef.current = activeTab;
      // Do NOT auto-minimize if user just clicked a LIVE button/banner to open/expand the Live Class Room
      if (Date.now() - lastLiveExpandAtRef.current < 600) {
        return;
      }
      if (activeLive && !isLiveClassMinimized) {
        setIsLiveClassMinimized(true);
      }
    }
  }, [activeTab, activeLive, isLiveClassMinimized, setIsLiveClassMinimized, lastLiveExpandAtRef]);

  if (!activeLive) return null;

  return (
    <Suspense fallback={null}>
      <LiveClassRoom
        liveClass={activeLive}
        onBack={() => setActiveLiveClassId(null)}
        isMinimized={isLiveClassMinimized}
        onMinimize={() => setIsLiveClassMinimized(true)}
        onExpand={() => setIsLiveClassMinimized(false)}
        activeTab={activeTab}
        isInsideBatch={isInsideBatch}
      />
    </Suspense>
  );
};

const HomeLiveBannerSection: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => {
  const { liveClasses, activeLiveClassId, setActiveLiveClassId, isLiveClassMinimized } = useApp();
  const activeLive = liveClasses.find((lc) => lc.id === activeLiveClassId);

  return (
    <>
      {liveClasses.length > 0 && !(activeLive && !isLiveClassMinimized) && (
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-2 space-y-2">
          {liveClasses.map((lc) => (
            <div
              key={lc.id}
              onClick={() => setActiveLiveClassId(lc.id)}
              className="rounded-2xl bg-gradient-to-r from-red-600/12 via-red-500/8 to-white dark:to-[#1e2028] px-3.5 py-2.5 shadow-xs flex items-center justify-between gap-3 cursor-pointer hover:shadow-sm transition"
            >
              <div className="flex flex-col items-start min-w-0 gap-0.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-extrabold uppercase tracking-wider">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  <span>LIVE</span>
                </span>
                <div className="text-sm font-extrabold text-slate-900 dark:text-white truncate max-w-full">
                  {lc.title}
                </div>
              </div>
              <button
                type="button"
                className="px-3.5 py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold border-0 outline-none cursor-pointer shrink-0 transition active:scale-95"
              >
                Join Live Class →
              </button>
            </div>
          ))}
        </div>
      )}
      {children}
    </>
  );
};
import { APP_BRAND } from './config/appBrand';
import { HomeDashboard } from './components/home/HomeDashboard';
import { NotificationsView } from './components/notifications/NotificationsView';
import { CreatePostModal } from './components/admin/CreatePostModal';
import { useNotificationWatcher } from './hooks/useNotificationWatcher';
import {
  initNativePushNotifications,
  initWebPushNotifications,
  attachPermissionRetryListeners,
} from './lib/pushNotificationBridge';
import { setAppThemeColor } from './lib/appThemeColor';
import { LmsProvider, useApp } from './lms/LmsContext';
import { secureStorage } from './lib/secureStorage';
import { DEFAULT_STUDENT_FEATURE_ACCESS } from './lms/types';
import { getLectureThumbnailUrl } from './lms/security';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useUIScale } from './hooks/useUIScale';
import { useViewHistory, useBackHandler } from './hooks/useBackNavigation';
import { forceUnlockAllScrollLocks } from './hooks/useScrollLock';

const LOCAL_STORAGE_THEME_KEY = 'math_mock_theme_v1';

function areTestsEqual(a: MathTest[], b: MathTest[]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  const bMap = new Map<string, MathTest>();
  for (let i = 0; i < b.length; i++) {
    const item = b[i];
    if (item && item.id) {
      bMap.set(item.id, item);
    }
  }
  if (bMap.size !== a.length) return false;
  for (let i = 0; i < a.length; i++) {
    const itemA = a[i];
    if (!itemA || !itemA.id) return false;
    const itemB = bMap.get(itemA.id);
    if (!itemB) return false;
    if (
      itemA.updatedAt !== itemB.updatedAt ||
      itemA.title !== itemB.title ||
      itemA.questions?.length !== itemB.questions?.length ||
      itemA.questionCount !== itemB.questionCount ||
      itemA.batchId !== itemB.batchId
    ) {
      return false;
    }
  }
  return true;
}

function areAttemptsEqual(a: TestAttempt[], b: TestAttempt[]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  const bMap = new Map<string, TestAttempt>();
  for (let i = 0; i < b.length; i++) {
    const item = b[i];
    if (item && item.id) {
      bMap.set(item.id, item);
    }
  }
  if (bMap.size !== a.length) return false;
  for (let i = 0; i < a.length; i++) {
    const itemA = a[i];
    if (!itemA || !itemA.id) return false;
    const itemB = bMap.get(itemA.id);
    if (!itemB) return false;
    const timeA = itemA.completedAt || itemA.createdAt;
    const timeB = itemB.completedAt || itemB.createdAt;
    if (timeA !== timeB || itemA.score !== itemB.score) {
      return false;
    }
  }
  return true;
}

interface NotificationWatcherHostProps {
  isAppLoaded: boolean;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenBatchLecture: (batchId: string, chapterId: string | null, lectureId: string) => void;
  onOpenBatch: (batchId: string) => void;
  onOpenTest: (testId: string) => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'error' | 'warning') => void;
  availableTests: MathTest[];
}

const NotificationWatcherHost: React.FC<NotificationWatcherHostProps> = ({
  isAppLoaded,
  onNavigateTab,
  onOpenBatchLecture,
  onOpenBatch,
  onOpenTest,
  onShowToast,
  availableTests,
}) => {
  const {
    user,
    batches,
    lectures,
    chapters,
    announcements,
    batchTests,
    isEnrolled,
    liveClasses,
    refreshLiveClasses,
    setActiveLiveClassId,
    setIsLiveClassMinimized,
    loadCurriculumForBatch,
  } = useApp();
  const isMaster = isMasterUser(user);
  const enrolledBatches = useMemo(() => batches.filter((b) => isEnrolled(b.id)), [batches, isEnrolled]);
  const enrolledBatchIds = useMemo(() => enrolledBatches.map((b) => b.id), [enrolledBatches]);

  const liveClassesRef = useRef(liveClasses);
  liveClassesRef.current = liveClasses;

  useNotificationWatcher({
    batches,
    lectures,
    chapters,
    announcements,
    batchTests,
    availableTests,
    enrolledBatchIds,
    isMaster,
    isAppLoaded,
  });

  const openLiveClass = useCallback(
    async (liveClassId: string, batchId?: string) => {
      const findMatch = (list: typeof liveClasses) =>
        (liveClassId ? list.find((lc) => lc.id === liveClassId) : undefined) ||
        (batchId ? list.find((lc) => Array.isArray(lc.batchIds) && lc.batchIds.includes(batchId)) : undefined) ||
        (list.length === 1 ? list[0] : undefined);

      // Immediate optimistic open if already in state
      const immediate = findMatch(liveClassesRef.current);
      if (immediate) {
        setActiveLiveClassId(immediate.id);
        setIsLiveClassMinimized(false);
        return;
      }

      // Otherwise force-refresh from worker (bypassing caches) before deciding
      const freshSessions = await refreshLiveClasses(true, true).catch(() => liveClassesRef.current);
      const matched = findMatch(freshSessions || []);
      if (matched) {
        setActiveLiveClassId(matched.id);
        setIsLiveClassMinimized(false);
        return;
      }

      onShowToast?.('This live class has ended.', 'info');
      if (batchId) {
        void loadCurriculumForBatch(batchId, true);
        onOpenBatch(batchId);
      } else {
        onNavigateTab('notifications');
      }
    },
    [refreshLiveClasses, setActiveLiveClassId, setIsLiveClassMinimized, onShowToast, loadCurriculumForBatch, onOpenBatch, onNavigateTab]
  );

  useEffect(() => {
    const handleOpenLiveEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ liveClassId?: string; batchId?: string }>).detail || {};
      void openLiveClass(String(detail.liveClassId || ''), detail.batchId ? String(detail.batchId) : undefined);
    };
    window.addEventListener('elevate:open-live-class', handleOpenLiveEvent);
    return () => window.removeEventListener('elevate:open-live-class', handleOpenLiveEvent);
  }, [openLiveClass]);

  const routeFromPushData = useMemo(
    () => (data: Record<string, any>) => {
      if (!data) {
        onNavigateTab('notifications');
        return;
      }
      const batchId = data.batchId || data.targetBatchId;
      const chapterId = data.chapterId || data.targetChapterId || null;
      const lectureId = data.lectureId || data.targetLectureId;
      const testId = data.testId || data.targetTestId;
      const liveClassId =
        data.liveClassId ||
        (typeof data.tagId === 'string' && data.tagId.includes('live_ann_')
          ? data.tagId.replace(/^.*live_ann_/, '')
          : undefined);
      const isLiveNotif = Boolean(liveClassId || data.actionTab === 'live-classes');

      if (isLiveNotif) {
        void openLiveClass(liveClassId ? String(liveClassId) : '', batchId ? String(batchId) : undefined);
        return;
      }
      if (testId) {
        onOpenTest(String(testId));
        return;
      }
      if (batchId && lectureId) {
        onOpenBatchLecture(String(batchId), chapterId ? String(chapterId) : null, String(lectureId));
        return;
      }
      if (batchId) {
        onOpenBatch(String(batchId));
        return;
      }
      if (data.actionTab) {
        onNavigateTab(data.actionTab as ActiveTab);
      } else {
        onNavigateTab('notifications');
      }
    },
    [onNavigateTab, openLiveClass, onOpenBatchLecture, onOpenBatch, onOpenTest]
  );

  useEffect(() => {
    if (!isAppLoaded) return;
    initNativePushNotifications(enrolledBatchIds, routeFromPushData).catch(() => {});
    initWebPushNotifications(enrolledBatchIds, routeFromPushData).catch(() => {});
    const detachRetries = attachPermissionRetryListeners(() => enrolledBatchIds, routeFromPushData);
    return detachRetries;
  }, [isAppLoaded, enrolledBatchIds, routeFromPushData]);

  // Handle cold-launch deep links when opened from a Web Push notification while browser/PWA was closed
  useEffect(() => {
    if (!isAppLoaded || typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const notifTab = url.searchParams.get('notifTab');
      const liveClassId = url.searchParams.get('liveClassId');
      const batchId = url.searchParams.get('batchId');
      const testId = url.searchParams.get('testId');
      if (notifTab || liveClassId || batchId || testId) {
        routeFromPushData({ actionTab: notifTab, liveClassId, batchId, testId });
        url.searchParams.delete('notifTab');
        url.searchParams.delete('liveClassId');
        url.searchParams.delete('batchId');
        url.searchParams.delete('testId');
        const cleaned = url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : '') + url.hash;
        window.history.replaceState({}, '', cleaned);
      }
    } catch {}
  }, [isAppLoaded, routeFromPushData]);

  return null;
};

export default function App() {
  const [activeTab, setActiveTabState] = useState<ActiveTab>('home');
  const [tabHistory, setTabHistory] = useState<ActiveTab[]>([]);
  const [visitedPrimaryTabs, setVisitedPrimaryTabs] = useState<Record<'home' | 'batches' | 'tests' | 'analytics', boolean>>({
    home: true,
    batches: false,
    tests: false,
    analytics: false,
  });

  useEffect(() => {
    if (activeTab === 'home' || activeTab === 'batches' || activeTab === 'tests' || activeTab === 'analytics') {
      setVisitedPrimaryTabs((prev) => (prev[activeTab] ? prev : { ...prev, [activeTab]: true }));
    }
  }, [activeTab]);
  const [isDesktopNotificationsOpen, setIsDesktopNotificationsOpen] = useState<boolean>(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      if ((window as any).Capacitor?.isNativePlatform?.() && (window as any).Capacitor?.getPlatform?.() === 'android') {
        return false;
      }
    } catch {}
    return window.innerWidth >= 768;
  });

  useEffect(() => {
    const handleResize = () => {
      try {
        if ((window as any).Capacitor?.isNativePlatform?.() && (window as any).Capacitor?.getPlatform?.() === 'android') {
          setIsDesktop(false);
          return;
        }
      } catch {}
      setIsDesktop(window.innerWidth >= 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // When on desktop and activeTab is set to notifications, convert it into the right-side drawer
  useEffect(() => {
    if (isDesktop && activeTab === 'notifications') {
      setIsDesktopNotificationsOpen(true);
      setActiveTabState('home');
    }
  }, [isDesktop, activeTab]);

  const [isGuestMigrationOpen, setIsGuestMigrationOpen] = useState<boolean>(false);
  const [guestMigrationSummary, setGuestMigrationSummary] = useState<GuestDataSummary | null>(null);
  const [chatbotInitialPrompt, setChatbotInitialPrompt] = useState<string | null>(null);
  const [batchesFilter, setBatchesFilter] = useState<'all' | 'my-batches'>('all');
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);
  const [selectedLectureId, setSelectedLectureId] = useState<string | null>(null);
  const [batchesStage, setBatchesStage] = useState<'batch_list' | 'folder_list' | 'folder_content' | 'lecture_view'>('batch_list');

  // YouTube-style Persistent Live Playback Engine
  const [persistentPlayback, setPersistentPlayback] = useState<PersistentPlaybackData | null>(null);
  const persistentPlaybackRef = useRef<PersistentPlaybackData | null>(null);
  persistentPlaybackRef.current = persistentPlayback;

  const handleCloseBatchPlayback = useCallback(() => setPersistentPlayback(null), []);

  const handlePlayLecture = useCallback(
    (
      lecture: {
        id: string;
        title: string;
        description?: string;
        encryptedVideoId: string;
        thumbnailUrl?: string;
        durationMinutes?: number;
        milestones?: any[];
      },
      batch: {
        id: string;
        title: string;
      },
      chapterId?: string | null
    ) => {
      const resolvedTitle = (
        (lecture as any)?.lectureTitle ||
        lecture?.title ||
        (lecture as any)?.name ||
        'Video Lecture'
      ).toString().trim() || 'Video Lecture';
      const resolvedDescription = (
        (lecture as any)?.lectureDescription ||
        lecture?.description ||
        ''
      ).toString().trim();
      const resolvedBatchTitle = (
        (batch as any)?.batchTitle ||
        batch?.title ||
        (batch as any)?.name ||
        'Course Batch'
      ).toString().trim() || 'Course Batch';

      try {
        window.dispatchEvent(new CustomEvent('elevate:close-live-class'));
      } catch {}

      setPersistentPlayback({
        lectureId: lecture.id,
        lectureTitle: resolvedTitle,
        lectureDescription: resolvedDescription,
        batchId: batch.id,
        batchTitle: resolvedBatchTitle,
        chapterId: chapterId || (lecture as any)?.chapterId || null,
        thumbnailUrl: getLectureThumbnailUrl(lecture) || lecture.thumbnailUrl,
        durationMinutes: lecture.durationMinutes,
        encryptedVideoId: lecture.encryptedVideoId,
        milestones: lecture.milestones,
        isMinimized: false,
        isPlaying: true,
      });
    },
    []
  );

  // Listen for programmatic video playback requests
  useEffect(() => {
    const handleElevatePlay = (e: any) => {
      const { lecture, batch, chapterId } = e.detail || {};
      if (lecture && batch) {
        handlePlayLecture(lecture, batch, chapterId);
      }
    };
    window.addEventListener('elevate:play-lecture', handleElevatePlay);
    return () => window.removeEventListener('elevate:play-lecture', handleElevatePlay);
  }, [handlePlayLecture]);

  // Listen for programmatic tab navigation requests
  useEffect(() => {
    const handleElevateNav = (e: any) => {
      const tab = e.detail?.tab;
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('elevate:nav', handleElevateNav);
    return () => window.removeEventListener('elevate:nav', handleElevateNav);
  }, []);

  // Global Android Native File Download Interceptor: guarantees all <a download> clicks across the app route to native downloader
  useEffect(() => {
    const handleGlobalDownloadClick = async (e: MouseEvent) => {
      const target = (e.target as HTMLElement)?.closest('a[download]') as HTMLAnchorElement | null;
      if (!target || !target.href) return;

      const cap = (window as any).Capacitor;
      const isNative = cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform();
      if (!isNative) return;

      const href = target.href;
      if (href.startsWith('blob:') || href.startsWith('data:')) {
        e.preventDefault();
        e.stopPropagation();
        const filename = target.getAttribute('download') || 'downloaded_file';
        await triggerBlobDownload(href, filename);
      }
    };

    document.addEventListener('click', handleGlobalDownloadClick, true);
    return () => document.removeEventListener('click', handleGlobalDownloadClick, true);
  }, []);

  const [initialSeekSeconds, setInitialSeekSeconds] = useState<number | null>(null);
  const [deviceLockStatus, setDeviceLockStatus] = useState<DeviceLockStatus | null>(null);
  const [deviceLockCheckedUid, setDeviceLockCheckedUid] = useState<string | null>(null);
  const isFreshSignInRef = useRef<boolean>(false);
  const deviceLockStatusRef = useRef<DeviceLockStatus | null>(null);
  useEffect(() => {
    deviceLockStatusRef.current = deviceLockStatus;
  }, [deviceLockStatus]);

  const [isLiveRoomActive, setIsLiveRoomActive] = useState<boolean>(false);

  // In batches section, user is "inside" a batch when viewing folders, chapter contents, or lecture player
  const isInsideBatch = activeTab === 'batches' && (Boolean(selectedBatchId) || batchesStage !== 'batch_list');
  const isFullVideoPlayerActive = Boolean((persistentPlayback && !persistentPlayback.isMinimized) || isLiveRoomActive);

  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const isInsideBatchRef = useRef(isInsideBatch);
  isInsideBatchRef.current = isInsideBatch;

  // Handle YouTube Studio / App incoming links from Android Share Sheet or PWA share_target
  useEffect(() => {
    const routeSharedText = (rawText: string, subject?: string) => {
      const activeAccount = auth.currentUser || getCachedAuthUser();
      const canUseStudioShare = isMasterUser(activeAccount) || isMasterWorkspaceMember(activeAccount?.email);
      if (!canUseStudioShare) return false;
      const payload = dispatchSharedYouTubePayload(rawText, subject);
      if (!payload) return false;
      const pendingDraft = getPendingStudioDraft();
      if (pendingDraft?.mode === 'lecture' || activeTabRef.current === 'batch-admin') {
        setActiveTab('batch-admin');
      } else {
        setActiveTab('live-classes');
      }
      return true;
    };

    try {
      const params = new URLSearchParams(window.location.search);
      const sharedUrl = params.get('share_url') || params.get('share_text') || '';
      const sharedTitle = params.get('share_title') || '';
      if (sharedUrl && routeSharedText(sharedUrl, sharedTitle)) {
        params.delete('share');
        params.delete('share_url');
        params.delete('share_text');
        params.delete('share_title');
        const nextQuery = params.toString();
        const cleanUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', cleanUrl);
      }
    } catch {}

    const pendingNative = (window as any).__elevatePendingAndroidShare;
    if (pendingNative?.text) {
      routeSharedText(pendingNative.text, pendingNative.subject);
      delete (window as any).__elevatePendingAndroidShare;
    }

    const onAndroidShare = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string; subject?: string }>).detail;
      if (detail?.text) {
        routeSharedText(detail.text, detail.subject);
        delete (window as any).__elevatePendingAndroidShare;
      }
    };

    window.addEventListener('elevate-android-share-raw', onAndroidShare);
    return () => window.removeEventListener('elevate-android-share-raw', onAndroidShare);
  }, []);

  // Track whether Chapter Full Screen or Subtopic Questions view is active (to hide mobile app header & bottom nav)
  const [isChapterFullScreenActive, setIsChapterFullScreenActive] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.body.classList.contains('elevate-chapter-fullscreen-active');
    }
    return false;
  });

  useEffect(() => {
    const handleChapterFullScreen = (e: Event) => {
      const customEvent = e as CustomEvent<{ active: boolean }>;
      setIsChapterFullScreenActive(Boolean(customEvent.detail?.active));
    };
    window.addEventListener('elevate:chapter-fullscreen-active', handleChapterFullScreen);
    return () => {
      window.removeEventListener('elevate:chapter-fullscreen-active', handleChapterFullScreen);
    };
  }, []);

  // Track whether Test Report & Analysis View is open (to hide app header & bottom nav)
  const [isReportAnalysisActive, setIsReportAnalysisActive] = useState(false);

  useEffect(() => {
    const handleReportAnalysis = (e: any) => {
      setIsReportAnalysisActive(Boolean(e.detail?.isOpen));
    };
    window.addEventListener('report-analysis-view-active', handleReportAnalysis);
    return () => {
      window.removeEventListener('report-analysis-view-active', handleReportAnalysis);
    };
  }, []);

  // Enterprise Omni-Channel Origin Context Engine (Guarantees seamless back navigation to exact origin)
  interface NavigationOriginContext {
    tab: ActiveTab;
    batchId?: string | null;
    chapterId?: string | null;
    lectureId?: string | null;
    folderTab?: 'videos' | 'notes_content' | 'tests' | null;
  }
  const [selectedFolderTab, setSelectedFolderTab] = useState<'videos' | 'notes_content' | 'tests'>('videos');
  const [testOriginContext, setTestOriginContext] = useState<NavigationOriginContext | null>(null);
  const testOriginContextRef = useRef<NavigationOriginContext | null>(null);

  // Track reactive navigation state in refs for synchronous, rock-solid context capture
  activeTabRef.current = activeTab;
  const selectedBatchIdRef = useRef(selectedBatchId);
  selectedBatchIdRef.current = selectedBatchId;
  const selectedChapterIdRef = useRef(selectedChapterId);
  selectedChapterIdRef.current = selectedChapterId;
  const selectedLectureIdRef = useRef(selectedLectureId);
  selectedLectureIdRef.current = selectedLectureId;
  const selectedFolderTabRef = useRef(selectedFolderTab);
  selectedFolderTabRef.current = selectedFolderTab;

  const captureOriginContext = useCallback((explicitOrigin?: Partial<NavigationOriginContext>) => {
    const currentTab = activeTabRef.current;
    if (explicitOrigin) {
      const origin: NavigationOriginContext = {
        tab: explicitOrigin.tab || currentTab,
        batchId: explicitOrigin.batchId !== undefined ? explicitOrigin.batchId : selectedBatchIdRef.current,
        chapterId: explicitOrigin.chapterId !== undefined ? explicitOrigin.chapterId : selectedChapterIdRef.current,
        lectureId: explicitOrigin.lectureId !== undefined ? explicitOrigin.lectureId : selectedLectureIdRef.current,
        folderTab: explicitOrigin.folderTab !== undefined ? explicitOrigin.folderTab : (currentTab === 'batches' ? (selectedFolderTabRef.current || 'tests') : null),
      };
      testOriginContextRef.current = origin;
      setTestOriginContext(origin);
      setReturnTabAfterResults(origin.tab);
      return;
    }

    if (currentTab !== 'take-test' && currentTab !== 'omr-test' && currentTab !== 'results') {
      const origin: NavigationOriginContext = {
        tab: currentTab,
        batchId: selectedBatchIdRef.current,
        chapterId: selectedChapterIdRef.current,
        lectureId: selectedLectureIdRef.current,
        folderTab: currentTab === 'batches' ? (selectedFolderTabRef.current || 'tests') : null,
      };
      testOriginContextRef.current = origin;
      setTestOriginContext(origin);
      setReturnTabAfterResults(currentTab);
    }
  }, []);

  const {
    deferredPrompt,
    isIOS,
    isIframe,
    isModalOpen: isInstallModalOpen,
    setIsModalOpen: setIsInstallModalOpen,
    triggerInstall: triggerInstallPrompt,
  } = usePWAInstall();

  const setActiveTab = useCallback((newTab: ActiveTab | ((prev: ActiveTab) => ActiveTab)) => {
    const prev = activeTabRef.current;
    const resolvedTab = typeof newTab === 'function' ? newTab(prev) : newTab;
    if (prev === resolvedTab) return;

    const metricName = `tab:${resolvedTab}`;
    startUiTransition(metricName);

    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }

    const isPrimaryTabSwitch =
      (prev === 'home' || prev === 'batches' || prev === 'tests' || prev === 'analytics') &&
      (resolvedTab === 'home' || resolvedTab === 'batches' || resolvedTab === 'tests' || resolvedTab === 'analytics');

    if (isPrimaryTabSwitch) {
      runViewTransition(
        () => {
          flushSync(() => {
            setActiveTabState(resolvedTab);
          });
        },
        { type: 'fade-through' }
      );
    } else if (resolvedTab === 'omr-test' || resolvedTab === 'take-test' || resolvedTab === 'results') {
      // Preloaded chunks: commit synchronously so previous page never flashes behind closing modal
      flushSync(() => {
        setActiveTabState(resolvedTab);
      });
    } else {
      startTransition(() => {
        setActiveTabState(resolvedTab);
      });
    }

    setTimeout(() => {
      setTabHistory((history) => {
        if (history[history.length - 1] === prev) return history;
        return [...history, prev];
      });
    }, 0);

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          endUiTransition(metricName, { from: prev, to: resolvedTab });
        });
      });
    } else {
      endUiTransition(metricName, { from: prev, to: resolvedTab });
    }
  }, []);

  const goBack = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
    setTabHistory((history) => {
      const targetTab: ActiveTab = history.length === 0 ? 'home' : history[history.length - 1];
      const newHistory = history.length === 0 ? [] : history.slice(0, -1);
      setTimeout(() => {
        const isPrimaryTarget =
          targetTab === 'home' || targetTab === 'batches' || targetTab === 'tests' || targetTab === 'analytics';
        if (isPrimaryTarget) {
          runViewTransition(
            () => {
              flushSync(() => {
                setActiveTabState(targetTab);
              });
            },
            { type: 'shared-axis-back' }
          );
        } else {
          startTransition(() => {
            setActiveTabState(targetTab);
          });
        }
      }, 0);
      return newHistory;
    });
  }, []);

  const tabHistoryRef = useRef<ActiveTab[]>(tabHistory);
  useEffect(() => {
    tabHistoryRef.current = tabHistory;
  }, [tabHistory]);

  const goBackRef = useRef(goBack);
  useEffect(() => {
    goBackRef.current = goBack;
  }, [goBack]);

  const [returnTabAfterResults, setReturnTabAfterResults] = useState<ActiveTab>('home');
  const [omrInitialTab, setOmrInitialTab] = useState<'print' | 'scan' | 'keys' | 'review'>('print');
  const [omrSessionKey, setOmrSessionKey] = useState<string>(() => `omr_session_${Date.now()}`);
  const [isLectureViewActive, setIsLectureViewActive] = useState<boolean>(false);
  const [isAppLoaded, setIsAppLoaded] = useState<boolean>(false);
  const handleWelcomeFinish = useCallback(() => {
    setIsAppLoaded(true);
  }, []);

  // Instant synchronous auth hydration from local cache to prevent awakening/flickering effect
  const [cachedUser, setCachedUser] = useState<CachedAuthUser | null>(() => getCachedAuthUser());
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);

  useEffect(() => {
    if (APP_BRAND.isWhiteLabel && APP_BRAND.name) {
      document.title = `${APP_BRAND.name} — Mock Tests, OMR Studio & Notes`;
      const iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (iconLink && APP_BRAND.logoUrl) {
        iconLink.href = APP_BRAND.logoUrl;
      }
    }
  }, []);

  // Platform security guard (Android-only + iOS Standalone PWA enforcement)
  const [selectedInstituteId, setSelectedInstituteId] = useState<string | null>(() => {
    if (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa) return APP_BRAND.instituteId;
    if (isNativeAndroid()) return getSelectedAppInstituteId() || PRIMARY_WORKSPACE_ID;
    return getSelectedAppInstituteId();
  });
  const [workspaceCatalogRevision, setWorkspaceCatalogRevision] = useState<number>(0);
  const [isInstituteGuestMode, setIsInstituteGuestMode] = useState<boolean>(() =>
    getAppInstituteGuestMode()
  );

  const [platformAccess, setPlatformAccess] = useState(() => {
    const activeU = currentUser || cachedUser;
    return checkPlatformAccess(isMasterUser(activeU, selectedInstituteId));
  });

  useEffect(() => {
    const bumpCatalog = () => setWorkspaceCatalogRevision((prev) => prev + 1);
    window.addEventListener('master-workspaces-updated', bumpCatalog);
    return () => window.removeEventListener('master-workspaces-updated', bumpCatalog);
  }, []);

  useEffect(() => {
    const syncInstituteState = () => {
      const nextInstId = (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa)
        ? APP_BRAND.instituteId
        : (isNativeAndroid() ? (getSelectedAppInstituteId() || PRIMARY_WORKSPACE_ID) : getSelectedAppInstituteId());
      setSelectedInstituteId(nextInstId);
      setIsInstituteGuestMode(getAppInstituteGuestMode());
      const activeU = currentUser || cachedUser;
      const isInstMaster = isMasterUser(activeU, nextInstId);
      setPlatformAccess(checkPlatformAccess(isInstMaster));
      if (!isInstMaster && (activeTabRef.current === 'master-console' || activeTabRef.current === 'broadcast-post')) {
        setActiveTab('home');
      }
    };
    window.addEventListener(APP_INSTITUTE_CHANGED_EVENT, syncInstituteState);
    return () => window.removeEventListener(APP_INSTITUTE_CHANGED_EVENT, syncInstituteState);
  }, [currentUser, cachedUser]);

  useEffect(() => {
    const activeU = currentUser || cachedUser;
    const isInstMaster = isMasterUser(activeU, selectedInstituteId);
    setPlatformAccess(checkPlatformAccess(isInstMaster));
    if (!isInstMaster && (activeTabRef.current === 'master-console' || activeTabRef.current === 'broadcast-post')) {
      setActiveTab('home');
    }
  }, [currentUser, cachedUser, selectedInstituteId]);

  // Pagination for attempt history (on-demand loading)
  const [attemptsLimit, setAttemptsLimit] = useState<number>(30);
  const [hasMoreAttempts, setHasMoreAttempts] = useState<boolean>(false);
  const [isLoadingMoreAttempts, setIsLoadingMoreAttempts] = useState<boolean>(false);

  // Pagination for test library (on-demand loading)
  const [testsLimit, setTestsLimit] = useState<number>(40);
  const [hasMoreTests, setHasMoreTests] = useState<boolean>(false);
  const [isLoadingMoreTests, setIsLoadingMoreTests] = useState<boolean>(false);

  // Shared test link import confirmation state
  const [pendingImportedTest, setPendingImportedTest] = useState<MathTest | null>(null);

  // Detect share test parameter in URL on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('auditOmrPaper') === '1') {
        const rawAudit = secureStorage.getItem('elevate_audit_omr_paper_test');
        if (rawAudit) {
          const parsedAudit = JSON.parse(rawAudit);
          if (parsedAudit && Array.isArray(parsedAudit.questions)) {
            setCurrentTest(parsedAudit);
            setOmrInitialTab('print');
            setOmrSessionKey((k) => k + 1);
            setActiveTab('omr-test');
            return;
          }
        }
      }
      const shareParam = urlParams.get('shareTest') || urlParams.get('importTest');
      const hashMatch = window.location.hash.match(/shareTest=([^&]+)/);
      const shortHashMatch = window.location.hash.match(/s=([^&]+)/);
      const shortQueryMatch = urlParams.get('s');
      const shortId = shortQueryMatch || (shortHashMatch ? shortHashMatch[1] : null);

      if (shortId) {
        fetch(`/api/share/${encodeURIComponent(shortId)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (data && data.title && Array.isArray(data.questions)) {
              setPendingImportedTest({
                id: `shared_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                title: String(data.title),
                description: data.description || 'Shared Practice Assessment',
                topic: data.topic || 'General Mathematics',
                timeLimitMinutes: typeof data.timeLimitMinutes === 'number' ? data.timeLimitMinutes : (data.time || 15),
                passingScorePercentage: typeof data.passingScorePercentage === 'number' ? data.passingScorePercentage : 60,
                questions: data.questions,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                isPublic: true,
              });
            }
          })
          .catch(() => {});
      } else {
        const rawParam = shareParam || (hashMatch ? hashMatch[1] : null);
        if (rawParam) {
          const decodedTest = decodeTestFromShareUrl(rawParam);
          if (decodedTest) {
            setPendingImportedTest(decodedTest);
          }
        }
      }
    } catch (err) {
      console.warn('Error checking share test parameter:', err);
    }
  }, []);

  // Track the previous user UID and currently loaded data scope to safely switch scoped storage on auth transitions
  const initialUid = getCachedAuthUser()?.uid || null;
  const prevUserIdRef = useRef<string | null | undefined>(initialUid);
  const loadedUserIdRef = useRef<string | null>(initialUid);
  const hasCalculatedRollupRef = useRef(false);

  // System navigation back gestures and browser history tracking across all devices
  const { navigateBack } = useViewHistory<ActiveTab>(activeTab, setActiveTab, 'home');

  // Guarantee clean scroll behavior and instant scroll refresh across all top-level tab transitions
  useEffect(() => {
    forceUnlockAllScrollLocks();
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
    if (activeTab === 'home') {
      setSelectedLectureId(null);
      setIsLectureViewActive(false);
    } else if (activeTab !== 'batches') {
      setIsLectureViewActive(false);
    }
  }, [activeTab]);

  // UI Scale & Font Resolution management
  const { 
    scaleConfig, 
    updateScaleConfig, 
    resetToDefaults, 
    scale: uiScale, 
    setScale: setUiScale 
  } = useUIScale();
  
  // Theme state (Dark / Light)
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const savedTheme = secureStorage.getItem(LOCAL_STORAGE_THEME_KEY);
      if (savedTheme) return savedTheme === 'dark';
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      if (isDarkMode) {
        document.documentElement.classList.add('dark');
        secureStorage.setItem(LOCAL_STORAGE_THEME_KEY, 'dark');
      } else {
        document.documentElement.classList.remove('dark');
        secureStorage.setItem(LOCAL_STORAGE_THEME_KEY, 'light');
      }
      window.dispatchEvent(new Event('theme-changed'));

      // Dynamically update status bar theme-color to match app page header background exactly
      // Gemini Chatbot header: #ffffff (light) / #131314 (dark)
      // Note Studio header: #ffffff (light) / #0b0c10 (dark)
      // Master Console header: #ffffff (light) / #16181f (dark)
      // Welcome Splash Screen: #ffffff (light) / #0b0c10 (dark)
      // Settings & Storage modal: #ffffff (light) / #0b0c10 (dark)
      // Inside batch / Chapter contents / Notifications: #ffffff (light) / #0b0c10 (dark)
      // Standard page headers (home, batches catalog, tests, analytics): #ffffff (light) / #0b0c10 (dark)
      let statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      if (!isAppLoaded) {
        statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      } else if (isLiveRoomActive || isFullVideoPlayerActive) {
        statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      } else if (activeTab === 'settings' || activeTab === 'broadcast-post') {
        statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      } else if (activeTab === 'master-console') {
        statusBarColor = isDarkMode ? '#16181f' : '#ffffff';
      } else if (activeTab === 'notifications' || activeTab === 'live-classes' || (activeTab === 'batches' && isInsideBatch)) {
        statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      } else if (activeTab === 'chatbot') {
        statusBarColor = isDarkMode ? '#131314' : '#ffffff';
      } else if (activeTab === 'html-notes' || activeTab === 'notes-repository') {
        statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      } else {
        statusBarColor = isDarkMode ? '#0b0c10' : '#ffffff';
      }

      setAppThemeColor(statusBarColor);
      document.documentElement.style.colorScheme = isDarkMode ? 'dark' : 'light';
      document.documentElement.style.backgroundColor = isDarkMode ? '#0b0c10' : '#ffffff';
      const metaScheme = document.getElementById('app-color-scheme-meta') || document.querySelector('meta[name="color-scheme"]');
      if (metaScheme) {
        metaScheme.setAttribute('content', isDarkMode ? 'dark' : 'light');
      }

      // Update iOS status bar appearance
      const appleStatusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
      if (appleStatusBar) {
        appleStatusBar.setAttribute('content', isDarkMode ? 'black-translucent' : 'default');
      }

      // Synchronize Android Edge-to-Edge Status Bar with current theme
      syncNativeStatusBarTheme(isDarkMode);
    } catch (e) {
      console.warn('Theme storage and status bar sync error:', e);
    }
  }, [isDarkMode, activeTab, isInsideBatch, isAppLoaded, isFullVideoPlayerActive, isLiveRoomActive, isDesktop]);

  const toggleTheme = useCallback(() => {
    setIsDarkMode((prev) => !prev);
  }, []);

  // Synchronize theme when theme-changed event is dispatched from subcomponents
  useEffect(() => {
    const handleThemeChanged = () => {
      try {
        const saved = secureStorage.getItem(LOCAL_STORAGE_THEME_KEY);
        if (saved === 'dark') setIsDarkMode(true);
        else if (saved === 'light') setIsDarkMode(false);
        else if (typeof document !== 'undefined') {
          setIsDarkMode(document.documentElement.classList.contains('dark'));
        }
      } catch (e) {}
    };
    window.addEventListener('theme-changed', handleThemeChanged);
    return () => window.removeEventListener('theme-changed', handleThemeChanged);
  }, []);

  // Guard Master Console & Student Feature Access
  useEffect(() => {
    const isMaster = isMasterUser(currentUser || cachedUser);
    if (isMaster) return; // Master Admin always has 100% full access

    // Block Master Console & Broadcast Post Studio for non-master accounts
    if (activeTab === 'master-console' || activeTab === 'broadcast-post') {
      setActiveTab('home');
      return;
    }

    // Check student feature flags (synced from storage/Firestore)
    let access = DEFAULT_STUDENT_FEATURE_ACCESS;
    try {
      const saved = secureStorage.getItem('elevatelabs_student_feature_access_v2') || secureStorage.getItem('student_feature_access');
      if (saved) {
        const parsed = typeof saved === 'string' ? JSON.parse(saved) : saved;
        access = { ...DEFAULT_STUDENT_FEATURE_ACCESS, ...parsed };
      }
    } catch {}

    if (activeTab === 'create' && !access.enableTestCreatorStudio) {
      setActiveTab('home');
    } else if (activeTab === 'custom-builder' && !access.enableCustomTestBuilder) {
      setActiveTab('home');
    } else if (activeTab === 'bulk-print' && !access.enableOmrPrintStudio) {
      setActiveTab('home');
    } else if ((activeTab === 'notes-repository' || activeTab === 'html-notes') && !access.enableNotesStudio) {
      setActiveTab('home');
    } else if (activeTab === 'chatbot' && !access.enableThetaAiChatbot) {
      setActiveTab('home');
    }
  }, [activeTab, currentUser, cachedUser, setActiveTab]);
  
  // Scoped app data state (isolated between guest local mode & individual user accounts)
  // Hydrates immediately with the active account's dataset on frame 0
  const [tests, setTests] = useState<MathTest[]>(() => {
    const initialUser = getCachedAuthUser();
    const raw = loadScopedTests(initialUser?.uid);
    const isMaster = isMasterUser(initialUser);
    const isGuest = isGuestUser(initialUser);
    return mergePublishedMasterTests(raw, isMaster, isGuest, initialUser);
  });
  const [attempts, setAttempts] = useState<TestAttempt[]>(() => {
    const initialUser = getCachedAuthUser();
    return loadScopedAttempts(initialUser?.uid);
  });

  // Real-time synchronization for published master tests and remedial assignments across all accounts
  useEffect(() => {
    const activeUser = currentUser || cachedUser;
    const isMaster = isMasterUser(activeUser);
    const isGuest = isGuestUser(activeUser);

    // 1. Real-time Firestore snapshot listener for published master tests (Strictly 1 Read on launch)
    // Listens exclusively to single document: test_leaderboards/MASTER_CATALOG/summary/published_tests
    const unsubscribePublished = subscribeToPublishedMasterTests(() => {
      const activeUid = currentUser?.uid || cachedUser?.uid || null;
      const master = isMasterUser(currentUser || cachedUser);
      const guest = isGuestUser(currentUser || cachedUser);
      if (!master) {
        const scoped = loadScopedTests(activeUid);
        const merged = mergePublishedMasterTests(scoped, false, guest, currentUser || cachedUser);
        setTests((prev) => (areTestsEqual(prev, merged) ? prev : merged));
      }
    });

    // 2. Pull-on-open check for shared remedial directives (0 persistent student onSnapshot listeners)
    const activeUid = currentUser?.uid || cachedUser?.uid || null;
    const activeEmail = currentUser?.email || cachedUser?.email || null;

    const unsubscribeRemedial = subscribeToAssignedRemedialTests(activeUid, activeEmail, () => {
      // Triggers UI refresh via remedial-tests-updated event
    });

    // 3. Local storage event listener for same-device window sync
    const handlePublishedUpdated = () => {
      const targetUid = currentUser?.uid || cachedUser?.uid || null;
      const master = isMasterUser(currentUser || cachedUser);
      const guest = isGuestUser(currentUser || cachedUser);
      const scoped = loadScopedTests(targetUid);
      const merged = mergePublishedMasterTests(scoped, master, guest, currentUser || cachedUser);
      setTests((prev) => (areTestsEqual(prev, merged) ? prev : merged));
    };
    window.addEventListener('tests-published-updated', handlePublishedUpdated);
    window.addEventListener('batch-tests-updated', handlePublishedUpdated);
    window.addEventListener('batch-curriculum-updated', handlePublishedUpdated);

    return () => {
      unsubscribePublished();
      unsubscribeRemedial();
      window.removeEventListener('tests-published-updated', handlePublishedUpdated);
      window.removeEventListener('batch-tests-updated', handlePublishedUpdated);
      window.removeEventListener('batch-curriculum-updated', handlePublishedUpdated);
    };
  }, [currentUser, cachedUser]);

  const lastSavedTestsRef = useRef<MathTest[]>(tests);
  const lastSavedAttemptsRef = useRef<TestAttempt[]>(attempts);

  // Active session state for taking or reviewing tests
  const [activeSessionsMap, setActiveSessionsMap] = useState<Record<string, ActiveTestSession>>(() => {
    const initialUser = getCachedAuthUser();
    return loadAllScopedActiveSessions(initialUser?.uid);
  });
  const [activeTestSession, setActiveTestSession] = useState<ActiveTestSession | null>(() => {
    const initialUser = getCachedAuthUser();
    return loadScopedActiveSession(initialUser?.uid);
  });
  const [resumedSession, setResumedSession] = useState<ActiveTestSession | null>(null);
  const [pendingStartTest, setPendingStartTest] = useState<{ test: MathTest; mode: 'timed' | 'practice' } | null>(null);
  const [showResumeModal, setShowResumeModal] = useState<boolean>(false);
  const [globalDetailTest, setGlobalDetailTest] = useState<MathTest | null>(null);

  // Pre-warm TestRunner & OmrExamStudio chunks while user reads TestDetailModal
  useEffect(() => {
    if (!globalDetailTest) return;
    void import('./components/TestRunner');
    void import('./components/OmrExamStudio');
  }, [globalDetailTest]);

  const [isNavDrawerOpen, setIsNavDrawerOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentTest, setCurrentTest] = useState<MathTest | null>(null);
  const [testMode, setTestMode] = useState<'timed' | 'practice'>('timed');
  const [editingTest, setEditingTest] = useState<MathTest | null>(null);
  const [editorAiPromptOpen, setEditorAiPromptOpen] = useState<boolean>(false);
  const [lastAttempt, setLastAttempt] = useState<TestAttempt | null>(null);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'info' | 'error' | 'warning' } | null>(null);
  const [isFirestoreQuotaExceeded, setIsFirestoreQuotaExceeded] = useState<boolean>(false);
  const [hasDismissedQuotaBanner, setHasDismissedQuotaBanner] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('firebase_quota_banner_dismissed_session') === 'true';
    } catch {
      return false;
    }
  });

  const handleDismissQuotaBanner = useCallback(() => {
    setHasDismissedQuotaBanner(true);
    try {
      sessionStorage.setItem('firebase_quota_banner_dismissed_session', 'true');
    } catch {}
  }, []);

  // Show temporary toast notification
  const showToast = useCallback((message: string, type: 'success' | 'info' | 'error' | 'warning' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => {
      setNotification((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  // Listen for automatic URL Deep-Links from Official Gemini App or Shared Test links
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const importParam = params.get('importJson') || params.get('importData') || params.get('importCode');

    if (importParam) {
      try {
        const decoded = decodeURIComponent(importParam);
        let parsed: any;
        if (!isJsonFormat(decoded)) {
          parsed = parseTestFromText(decoded, 'General Math');
        } else {
          parsed = JSON.parse(decoded);
        }
        if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
          const deepTest: MathTest = {
            ...parsed,
            id: parsed.id || `gemini_link_${Date.now()}`,
            title: parsed.title || 'Imported Gemini Test',
            description: parsed.description || 'Test imported from Official Gemini Chat',
            topic: parsed.topic || 'General Math',
            difficulty: parsed.difficulty || 'Medium',
            timeLimitMinutes: parsed.timeLimitMinutes || 15,
            passingScorePercentage: parsed.passingScorePercentage || 60,
            questions: parsed.questions,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };

          setTests((prev) => {
            const exists = prev.some((t) => t.id === deepTest.id);
            return exists ? prev : [deepTest, ...prev];
          });
          showToast(`Imported test "${deepTest.title}" from Gemini URL!`, 'success');
          window.history.replaceState({}, document.title, window.location.pathname);
        }
      } catch (err) {
        console.warn('Deep link import parsing error:', err);
      }
    }
  }, [showToast]);

  // Save to account-scoped storage whenever tests change (only if they correspond to the currently active loaded user scope)
  useEffect(() => {
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    if (loadedUserIdRef.current === targetUid) {
      const isMaster = isMasterUser(currentUser || cachedUser);
      const testsToPersist = isMaster
        ? tests
        : tests.filter((t) => !((t as any).isBatchTest) && !(t.batchId && t.authorId !== targetUid));
      if (areTestsEqual(lastSavedTestsRef.current, testsToPersist)) return;
      lastSavedTestsRef.current = testsToPersist;
      saveScopedTests(targetUid, testsToPersist);
    }
  }, [tests, currentUser?.uid, cachedUser?.uid]);

  // Save to account-scoped storage whenever attempts change (only if they correspond to the currently active loaded user scope)
  useEffect(() => {
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    if (loadedUserIdRef.current === targetUid) {
      if (areAttemptsEqual(lastSavedAttemptsRef.current, attempts)) return;
      lastSavedAttemptsRef.current = attempts;
      saveScopedAttempts(targetUid, attempts);
    }
  }, [attempts, currentUser?.uid, cachedUser?.uid]);

  // Handle account switching / login / logout state isolation
  useEffect(() => {
    const currentUid = currentUser?.uid || cachedUser?.uid || null;

    // Only switch data if account state actually transitioned
    if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== currentUid) {
      // Reload tests and attempts from the newly active scope
      const scopedTests = loadScopedTests(currentUid);
      const isMaster = isMasterUser(currentUser || cachedUser);
      const isGuest = isGuestUser(currentUser || cachedUser);
      const mergedTests = mergePublishedMasterTests(scopedTests, isMaster, isGuest, currentUser || cachedUser);
      const scopedAttempts = loadScopedAttempts(currentUid);
      const scopedSessions = loadAllScopedActiveSessions(currentUid);
      lastSavedTestsRef.current = scopedTests;
      lastSavedAttemptsRef.current = scopedAttempts;
      setTests(mergedTests);
      setAttempts(scopedAttempts);
      setActiveSessionsMap(scopedSessions);
      setActiveTestSession(loadScopedActiveSession(currentUid));
      loadedUserIdRef.current = currentUid;
    }
    prevUserIdRef.current = currentUid;
  }, [currentUser?.uid, cachedUser?.uid]);

  // Automatically sync existing attempts to the test leaderboard backend
  const syncedAttemptIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (Array.isArray(attempts) && attempts.length > 0) {
      const activeUid = currentUser?.uid || cachedUser?.uid;
      attempts.forEach((att) => {
        if (!att || !att.testId) return;
        const syncKey = `${activeUid || 'anon'}:${att.id || att.testId}:${att.submittedAt || ''}`;
        if (syncedAttemptIdsRef.current.has(syncKey)) return;
        syncedAttemptIdsRef.current.add(syncKey);
        syncLeaderboardEntry(att, activeUid).catch(() => {
          syncedAttemptIdsRef.current.delete(syncKey);
        });
      });
    }
  }, [attempts, currentUser?.uid, cachedUser?.uid]);

  // Reusable callback to process a newly authenticated user account
  const handleUserAuthenticated = useCallback((user: User) => {
    setCurrentUser(user);
    const cachePayload: CachedAuthUser = {
      uid: user.uid,
      displayName: user.displayName,
      email: user.email,
      photoURL: user.photoURL,
    };
    setCachedUser(cachePayload);
    setCachedAuthUser(cachePayload);
    setIsAuthLoading(false);

    // Reload tests, attempts and active sessions strictly from the authenticated user's scope
    const isMaster = isMasterUser(user);
    const isGuest = isGuestUser(user);
    const scopedTests = loadScopedTests(user.uid);
    const mergedTests = mergePublishedMasterTests(scopedTests, isMaster, isGuest, user);
    const scopedAttempts = loadScopedAttempts(user.uid);
    const scopedSessions = loadAllScopedActiveSessions(user.uid);
    lastSavedTestsRef.current = scopedTests;
    lastSavedAttemptsRef.current = scopedAttempts;
    setTests(mergedTests);
    setAttempts(scopedAttempts);
    setActiveSessionsMap(scopedSessions);
    setActiveTestSession(loadScopedActiveSession(user.uid));
    loadedUserIdRef.current = user.uid;
    prevUserIdRef.current = user.uid;

    // Register or merge user profile stats in Firestore background
    syncUserProfile(user).catch((err) => {
      console.warn('Background sync user profile warning:', err);
    });

    // Ensure app-initial-splash placeholder is removed if present
    const splashEl = document.getElementById('app-initial-splash');
    if (splashEl && splashEl.parentNode) {
      splashEl.parentNode.removeChild(splashEl);
    }
    const isNativeApp = isNativeAndroid();
    document.body.classList.toggle('is-native-android', isNativeApp);
    document.documentElement.classList.toggle('is-native-android', isNativeApp);
  }, []);

  // Sync Master Workspaces & Team Admin permissions in real time (properly cleaned up on user change/unmount)
  useEffect(() => {
    const activeUser = currentUser || cachedUser;
    if (!activeUser || isGuestUser(activeUser)) return;

    fetchMasterWorkspacesFromCloud().catch(() => {});
    const unsubWorkspaces = subscribeToMasterWorkspaces(() => {
      window.dispatchEvent(new CustomEvent('master-workspace-membership-changed'));
    });
    const handleMembershipChange = () => {
      const latestUser = auth.currentUser || getCachedAuthUser() || activeUser;
      const targetInstId = (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa)
        ? APP_BRAND.instituteId
        : (getSelectedAppInstituteId() || (isNativeAndroid() ? PRIMARY_WORKSPACE_ID : null));
      const stillMaster = isMasterUser(latestUser, targetInstId);
      setPlatformAccess(checkPlatformAccess(stillMaster));
      if (!stillMaster && (activeTabRef.current === 'master-console' || activeTabRef.current === 'broadcast-post')) {
        setActiveTab('home');
      }
    };
    window.addEventListener('master-workspace-membership-changed', handleMembershipChange);
    return () => {
      unsubWorkspaces();
      window.removeEventListener('master-workspace-membership-changed', handleMembershipChange);
    };
  }, [currentUser?.uid, cachedUser?.uid]);

  // Top-Level Native Android Hardware Integration (Active for both Guest & Authenticated users)
  useEffect(() => {
    const cleanupNative = initNativeHardwareIntegration({
      onHardwareBack: () => {
        // 1. If in-app back stack (modals, drawers, fullscreen exit) handled it
        if (triggerBack()) return true;

        // 2. If video player is expanded, minimize to miniplayer first
        if (persistentPlaybackRef.current && !persistentPlaybackRef.current.isMinimized) {
          setPersistentPlayback((prev) => prev ? { ...prev, isMinimized: true } : null);
          return true;
        }

        // 3. If inside a batch, step back hierarchically (lecture -> chapter -> batch catalog)
        if (activeTabRef.current === 'batches' && isInsideBatchRef.current) {
          if (selectedLectureIdRef.current) {
            setSelectedLectureId(null);
            return true;
          }
          if (selectedChapterIdRef.current) {
            setSelectedChapterId(null);
            return true;
          }
          if (selectedBatchIdRef.current) {
            setSelectedBatchId(null);
            return true;
          }
        }

        // 4. Pop through historical route stack (e.g. Analytics -> Tests -> Batches -> Home)
        if (tabHistoryRef.current.length > 0) {
          goBackRef.current();
          return true;
        }

        // 5. If history is empty and user is not on home screen, navigate to home
        if (activeTabRef.current !== 'home') {
          setActiveTab('home');
          return true;
        }

        // 5. User is on HOME screen:
        // If video is playing in miniplayer, smoothly transition to Android OS PiP on exit!
        if (getIsNativePlaybackPlaying() || (persistentPlaybackRef.current && persistentPlaybackRef.current.isPlaying)) {
          enterNativePip().catch(() => {});
          return true;
        }

        // 6. Otherwise exit the app cleanly
        exitNativeApp();
        return true;
      },
    });

    return () => {
      cleanupNative();
    };
  }, []);

  // Firebase Auth Listener & Mobile Redirect Result Check
  useEffect(() => {
    checkRedirectResult().then((user) => {
      if (user) {
        handleUserAuthenticated(user);
        showToast(`Signed in as ${user.displayName || user.email}. Cloud sync enabled.`, 'success');
      }
    });

    const unsubscribe = onAuthStateChanged(
      auth,
      (user) => {
        if (user) {
          handleUserAuthenticated(user);
          syncHub.startSyncHub(user.uid);
          smartCoordinator.flushWriteQueue().catch(() => {});

          // Feature C: Prompt for atomic guest data migration if unmigrated progress exists
          try {
            const isDismissed = secureStorage.getItem(`mockmc_guest_migration_dismissed_${user.uid}`);
            const isAlreadyMigrated = secureStorage.getItem(`mockmc_guest_migrated_to_${user.uid}`);
            if (!isDismissed && !isAlreadyMigrated) {
              getGuestDataSummary().then((summary) => {
                if (summary.hasData) {
                  setGuestMigrationSummary(summary);
                  setIsGuestMigrationOpen(true);
                }
              }).catch(() => {});
            }
          } catch {}
        } else {
          setCurrentUser(null);
          setCachedUser(null);
          setCachedAuthUser(null);
          setUserProfile(null);
          syncHub.stopSyncHub();
          const guestTests = loadScopedTests(null);
          const guestAttempts = loadScopedAttempts(null);
          const guestSessions = loadAllScopedActiveSessions(null);
          const mergedGuestTests = mergePublishedMasterTests(guestTests, false, true);
          setTests(mergedGuestTests);
          setAttempts(guestAttempts);
          setActiveSessionsMap(guestSessions);
          setActiveTestSession(loadScopedActiveSession(null));
          loadedUserIdRef.current = null;
          prevUserIdRef.current = null;
        }
        setIsAuthLoading(false);
      },
      (error) => {
        console.warn('Firebase Auth state change error:', error);
        setIsAuthLoading(false);
      }
    );
    return () => unsubscribe();
  }, [showToast, handleUserAuthenticated]);

  // One-shot Device Verification on login / cold launch (0 permanent listeners on verified devices)
  useEffect(() => {
    if (!currentUser || isMasterUser(currentUser) || isGuestUser(currentUser)) {
      setDeviceLockStatus(null);
      setDeviceLockCheckedUid(currentUser?.uid || null);
      return;
    }

    let disposed = false;

    resolveDeviceSecurityMetadata()
      .then(async ({ metadata: currentDev, securityProfile }) => {
        if (disposed) return;

        if (securityProfile) {
          if (securityProfile.isEmulator) {
            clearVerifiedDeviceCache();
            setDeviceLockStatus({
              allowed: false,
              blockedReason: 'emulator_blocked',
              currentDeviceLabel: currentDev.label,
              currentDeviceId: currentDev.id,
              userEmail: currentUser.email || '',
              userName: currentUser.displayName || '',
            });
            setDeviceLockCheckedUid(currentUser.uid);
            return;
          }
          if (securityProfile.isCloned) {
            clearVerifiedDeviceCache();
            setDeviceLockStatus({
              allowed: false,
              blockedReason: 'cloned_blocked',
              currentDeviceLabel: currentDev.label,
              currentDeviceId: currentDev.id,
              userEmail: currentUser.email || '',
              userName: currentUser.displayName || '',
            });
            setDeviceLockCheckedUid(currentUser.uid);
            return;
          }
          if (!securityProfile.signatureValid) {
            clearVerifiedDeviceCache();
            setDeviceLockStatus({
              allowed: false,
              blockedReason: 'tamper_blocked',
              currentDeviceLabel: currentDev.label,
              currentDeviceId: currentDev.id,
              userEmail: currentUser.email || '',
              userName: currentUser.displayName || '',
            });
            setDeviceLockCheckedUid(currentUser.uid);
            return;
          }
        }

        const currentDevId = currentDev.id || getOrCreateDeviceId();
        const cachedDevId = getVerifiedDeviceCache(currentUser.uid);
        const isFreshLogin = isFreshSignInRef.current;

        if (cachedDevId && cachedDevId === currentDevId && !isFreshLogin) {
          // Already verified on this device: open home page immediately with 0 spinner & 0 writes
          setDeviceLockCheckedUid(currentUser.uid);
          enforceDeviceLock(currentUser, { isFreshLogin: false })
            .then((status) => {
              if (!disposed && !status.allowed) {
                setDeviceLockStatus(status);
              }
            })
            .catch(() => {});
          return;
        }

        // Fresh login or unverified device: single one-shot check
        const status = await enforceDeviceLock(currentUser, { isFreshLogin });
        if (disposed) return;
        isFreshSignInRef.current = false;
        setDeviceLockStatus(status.allowed ? null : status);
        setDeviceLockCheckedUid(currentUser.uid);
      })
      .catch(() => {
        if (!disposed) setDeviceLockCheckedUid(currentUser.uid);
      });

    return () => {
      disposed = true;
    };
  }, [currentUser]);

  // Temporary listener ONLY when this account is actively blocked on DeviceLockedModal
  useEffect(() => {
    if (
      !currentUser ||
      isMasterUser(currentUser) ||
      isGuestUser(currentUser) ||
      deviceLockStatus?.blockedReason !== 'device_mismatch'
    ) {
      return;
    }

    let disposed = false;
    const unsub = listenerManager.subscribeDocument(
      `users/${currentUser.uid}`,
      () => doc(db, 'users', currentUser.uid),
      (snap) => {
        const data = snap.exists() ? snap.data() : null;
        if (!data?.registeredDeviceId) {
          enforceDeviceLock(currentUser, { prefetchedData: data, isFreshLogin: true }).then((status) => {
            if (disposed) return;
            if (status.allowed) {
              setDeviceLockStatus(null);
              setDeviceLockCheckedUid(currentUser.uid);
              showToast('Device reset approved! Welcome back.', 'success');
            } else {
              setDeviceLockStatus(status);
            }
          });
        }
      },
      (err) => {
        console.warn('Blocked-device reset listener notice:', err);
      }
    );

    return () => {
      disposed = true;
      unsub();
    };
  }, [currentUser, deviceLockStatus?.blockedReason, showToast]);

  // Global listener for firestore quota limit exhaustion and reset
  useEffect(() => {
    const handleQuotaExceeded = () => {
      setIsFirestoreQuotaExceeded(true);
    };
    const handleQuotaReset = () => {
      setIsFirestoreQuotaExceeded(false);
      setHasDismissedQuotaBanner(false);
      try {
        sessionStorage.removeItem('firebase_quota_banner_dismissed_session');
      } catch {}
      smartCoordinator.flushWriteQueue().catch(() => {});
      if (currentUser?.uid) {
        syncHub.startSyncHub(currentUser.uid);
      }
    };

    window.addEventListener('firestore-quota-exceeded', handleQuotaExceeded);
    window.addEventListener('firestore-quota-reset', handleQuotaReset);
    return () => {
      window.removeEventListener('firestore-quota-exceeded', handleQuotaExceeded);
      window.removeEventListener('firestore-quota-reset', handleQuotaReset);
    };
  }, [currentUser?.uid]);

  // Periodic timer to automatically detect daily quota rollover (12:30 PM IST / Pacific Midnight)
  useEffect(() => {
    const runCheck = () => {
      const didReset = checkAndResetQuotaOnNewDay();
      if (didReset) {
        setIsFirestoreQuotaExceeded(false);
        setHasDismissedQuotaBanner(false);
        try {
          sessionStorage.removeItem('firebase_quota_banner_dismissed_session');
        } catch {}
        smartCoordinator.flushWriteQueue().catch(() => {});
        if (currentUser?.uid) {
          syncHub.startSyncHub(currentUser.uid);
        }
        showToast('Daily database limits refreshed! Resuming cloud synchronization.', 'success');
      }
    };

    // Run check immediately on mount
    runCheck();

    const interval = setInterval(runCheck, 60000); // Check once per minute
    return () => clearInterval(interval);
  }, [showToast, currentUser?.uid]);

  // 0. Single-Bus Reactive Data Subscriptions (Tests, Attempts, Preferences)
  useEffect(() => {
    const unsubTests = syncHub.subscribe('tests', (testsList) => {
      if (Array.isArray(testsList)) {
        const isMaster = isMasterUser(currentUser || cachedUser);
        const isGuest = isGuestUser(currentUser || cachedUser);
        const merged = mergePublishedMasterTests(testsList, isMaster, isGuest);
        setTests((prev) => {
          if (areTestsEqual(prev, merged)) return prev;
          lastSavedTestsRef.current = testsList;
          return merged;
        });
      }
    });
    const unsubAttempts = syncHub.subscribe('attempts', (attemptsList) => {
      if (Array.isArray(attemptsList)) {
        setAttempts((prev) => {
          if (areAttemptsEqual(prev, attemptsList)) return prev;
          lastSavedAttemptsRef.current = attemptsList;
          return attemptsList;
        });
      }
    });
    const unsubPref = syncHub.subscribe('preferences', (prof) => {
      if (prof) {
        setUserProfile(prof);
      }
    });
    return () => {
      unsubTests();
      unsubAttempts();
      unsubPref();
    };
  }, [currentUser, cachedUser]);

  // Listen for IndexedDB background hydration and updates to ensure UI displays all data
  useEffect(() => {
    const handleStorageHydrated = (e: Event) => {
      const customEvent = e as CustomEvent;
      const activeUid = currentUser?.uid || cachedUser?.uid || null;
      const eventUid = customEvent?.detail?.userId;
      if (eventUid === undefined || eventUid === activeUid) {
        const loadedTests = loadScopedTests(activeUid);
        const isMaster = isMasterUser(currentUser || cachedUser);
        const isGuest = isGuestUser(currentUser || cachedUser);
        const merged = mergePublishedMasterTests(loadedTests, isMaster, isGuest);
        setTests((prev) => {
          if (areTestsEqual(prev, merged)) return prev;
          lastSavedTestsRef.current = loadedTests;
          return merged;
        });

        const loadedAttempts = loadScopedAttempts(activeUid);
        setAttempts((prev) => {
          if (areAttemptsEqual(prev, loadedAttempts)) return prev;
          lastSavedAttemptsRef.current = loadedAttempts;
          return loadedAttempts;
        });

        setActiveSessionsMap(loadAllScopedActiveSessions(activeUid));
      }
    };

    const handleTestsUpdated = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent?.detail?.source === 'saveScopedTests') return;
      const activeUid = currentUser?.uid || cachedUser?.uid || null;
      const eventUid = customEvent?.detail?.userId;
      if (eventUid === undefined || eventUid === activeUid) {
        const loaded = loadScopedTests(activeUid);
        const isMaster = isMasterUser(currentUser || cachedUser);
        const isGuest = isGuestUser(currentUser || cachedUser);
        const merged = mergePublishedMasterTests(loaded, isMaster, isGuest);
        setTests((prev) => {
          if (areTestsEqual(prev, merged)) return prev;
          lastSavedTestsRef.current = loaded;
          return merged;
        });
      }
    };

    const handleAttemptsUpdated = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent?.detail?.source === 'saveScopedAttempts') return;
      const activeUid = currentUser?.uid || cachedUser?.uid || null;
      const eventUid = customEvent?.detail?.userId;
      if (eventUid === undefined || eventUid === activeUid) {
        const loaded = loadScopedAttempts(activeUid);
        setAttempts((prev) => {
          if (areAttemptsEqual(prev, loaded)) return prev;
          lastSavedAttemptsRef.current = loaded;
          return loaded;
        });
      }
    };

    window.addEventListener('app-storage-hydrated', handleStorageHydrated);
    window.addEventListener('tests-updated', handleTestsUpdated);
    window.addEventListener('attempts-updated', handleAttemptsUpdated);

    return () => {
      window.removeEventListener('app-storage-hydrated', handleStorageHydrated);
      window.removeEventListener('tests-updated', handleTestsUpdated);
      window.removeEventListener('attempts-updated', handleAttemptsUpdated);
    };
  }, [currentUser?.uid, cachedUser?.uid]);

  // Reset scroll position to top whenever active tab changes
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [activeTab]);

  const deletedIdsHash = (userProfile?.deletedTestIds || []).join(',');

  // 1. Tests Catalog Synchronization (Non-destructive through SmartLocalCoordinator)
  const refreshTestsCatalog = useCallback(async (limitCount = testsLimit, force = false) => {
    const activeUid = currentUser?.uid || cachedUser?.uid || null;
    const deletedIds = getAllDeletedTestIds(activeUid);
    if (userProfile?.deletedTestIds && Array.isArray(userProfile.deletedTestIds)) {
      const currentLocalTests = loadScopedTests(activeUid);
      const activeOrPendingIds = new Set(
        currentLocalTests
          .filter((t) => t && (t._syncStatus === 'pending' || smartCoordinator.isPending('tests', t.id)))
          .map((t) => t.id)
      );

      userProfile.deletedTestIds.forEach((id) => {
        if (id && !activeOrPendingIds.has(id)) {
          deletedIds.add(id);
          markTestAsDeletedInScopedStorage(activeUid, id);
        }
      });
    }

    try {
      const cloudTests = await fetchTestsFromFirestore(limitCount, force);
      setHasMoreTests(cloudTests.length >= limitCount);
      const isMaster = isMasterUser(currentUser || cachedUser);
      const isGuest = isGuestUser(currentUser || cachedUser);
      let combinedTests = cloudTests;
      if (isMaster) {
        const wsTests = await fetchWorkspaceTestsForUser(currentUser?.email || cachedUser?.email).catch(() => []);
        if (wsTests.length > 0) {
          const map = new Map<string, MathTest>();
          cloudTests.forEach((t) => t?.id && map.set(t.id, t));
          wsTests.forEach((wt) => wt?.id && map.set(wt.id, wt));
          combinedTests = Array.from(map.values());
        }
      }
      const reconciled = smartCoordinator.reconcileTests(activeUid, combinedTests, deletedIds);
      const merged = mergePublishedMasterTests(reconciled, isMaster, isGuest);
      setTests((prev) => (areTestsEqual(prev, merged) ? prev : merged));
    } catch (err) {
      console.warn('Could not fetch cloud tests:', err);
    }
  }, [currentUser?.uid, cachedUser?.uid, deletedIdsHash, testsLimit]);

  // 2. Attempts History Synchronization (Non-destructive through SmartLocalCoordinator)
  const refreshAttemptsHistory = useCallback(async (limitCount = attemptsLimit, force = false) => {
    const activeUid = currentUser?.uid;
    if (!activeUid || isFirestoreQuotaExceeded) return;

    try {
      const cloudAttempts = await fetchUserAttemptsFromFirestore(activeUid, limitCount, force);
      setHasMoreAttempts(cloudAttempts.length >= limitCount);
      const reconciled = smartCoordinator.reconcileAttempts(activeUid, cloudAttempts);
      setAttempts((prev) => (areAttemptsEqual(prev, reconciled) ? prev : reconciled));
    } catch (err) {
      console.warn('Could not fetch cloud attempts:', err);
    }
  }, [currentUser?.uid, isFirestoreQuotaExceeded, attemptsLimit]);

  // Reset pagination limit when authenticated user switches and flush coordinator outbox queue
  useEffect(() => {
    setAttemptsLimit(30);
    setTestsLimit(40);
    if (currentUser?.uid) {
      smartCoordinator.flushWriteQueue().catch(() => {});
    }
  }, [currentUser?.uid]);

  // Flush any queued outbox writes when network returns or component boots
  useEffect(() => {
    smartCoordinator.flushWriteQueue().catch(() => {});
  }, []);

  // Real-time synchronization of First & Latest attempts from userProfile.testHistories across devices (0 reads from attempts collection!)
  const testHistoriesHash = ((): string => {
    if (!userProfile?.testHistories) return '';
    try {
      const keys = Object.keys(userProfile.testHistories).sort();
      return keys.map((k) => {
        const entry = userProfile.testHistories[k];
        return `${k}:${entry?.firstAttempt?.id || ''}:${entry?.lastAttempt?.id || ''}:${entry?.lastAttempt?.score ?? ''}`;
      }).join('|');
    } catch {
      return '';
    }
  })();

  useEffect(() => {
    if (!currentUser?.uid || !userProfile?.testHistories) return;
    const activeUid = currentUser.uid;

    const crossSynced: TestAttempt[] = [];
    ((Object.values(userProfile.testHistories) as (TestHistoryEntry | undefined)[]) || []).forEach((entry) => {
      if (!entry) return;
      if (entry.firstAttempt) crossSynced.push(entry.firstAttempt);
      if (entry.lastAttempt && entry.lastAttempt.id !== entry.firstAttempt?.id) {
        crossSynced.push(entry.lastAttempt);
      }
    });

    if (crossSynced.length === 0) return;

    setAttempts((prev) => {
      const prevMap = new Map<string, TestAttempt>(prev.map((a) => [a.id, a]));
      let hasChange = false;
      for (const a of crossSynced) {
        if (!a || !a.id) continue;
        const existing = prevMap.get(a.id);
        if (!existing || existing.completedAt !== a.completedAt || existing.score !== a.score) {
          hasChange = true;
          break;
        }
      }
      if (!hasChange) return prev;

      const seen = new Map<string, TestAttempt>();
      // Preserve existing attempts
      prev.forEach((a) => {
        if (a && a.id) seen.set(a.id, a);
      });
      // Add or update with cross-synced first and latest attempts
      crossSynced.forEach((a) => {
        if (a && a.id) seen.set(a.id, a);
      });
      const merged = Array.from(seen.values());
      merged.sort((a, b) => new Date(b.completedAt || b.createdAt || 0).getTime() - new Date(a.completedAt || a.createdAt || 0).getTime());
      lastSavedAttemptsRef.current = merged;
      setTimeout(() => {
        saveScopedAttempts(activeUid, merged);
      }, 0);
      return merged;
    });
  }, [currentUser?.uid, testHistoriesHash]);

  const handleLoadMoreAttempts = useCallback(async () => {
    setIsLoadingMoreAttempts(true);
    try {
      const nextLimit = attemptsLimit + 10;
      setAttemptsLimit(nextLimit);
      await refreshAttemptsHistory(nextLimit, true);
    } finally {
      setIsLoadingMoreAttempts(false);
    }
  }, [attemptsLimit, refreshAttemptsHistory]);

  const handleLoadMoreTests = useCallback(async () => {
    setIsLoadingMoreTests(true);
    try {
      const nextLimit = testsLimit + 10;
      setTestsLimit(nextLimit);
      await refreshTestsCatalog(nextLimit, true);
    } finally {
      setIsLoadingMoreTests(false);
    }
  }, [testsLimit, refreshTestsCatalog]);

  // Auth Action Handlers
  const handleSignIn = async () => {
    if (isAuthLoading) return;
    setIsAuthLoading(true);
    try {
      const user = await signInWithGoogle();
      if (user) {
        isFreshSignInRef.current = true;
        setCurrentUser(user);
        setAppInstituteGuestMode(false);
        setIsInstituteGuestMode(false);
        if (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa) {
          setSelectedAppInstituteId(APP_BRAND.instituteId);
          setSelectedInstituteId(APP_BRAND.instituteId);
        } else if (isNativeAndroid() && !selectedInstituteId) {
          const fallbackInst = getSelectedAppInstituteId() || PRIMARY_WORKSPACE_ID;
          setSelectedAppInstituteId(fallbackInst);
          setSelectedInstituteId(fallbackInst);
        }
        const cachePayload: CachedAuthUser = {
          uid: user.uid,
          displayName: user.displayName,
          email: user.email,
          photoURL: user.photoURL,
        };
        setCachedUser(cachePayload);
        setCachedAuthUser(cachePayload);
        showToast(`Signed in as ${user.displayName || user.email}!`, 'success');
      }
    } catch (err: any) {
      const errCode = err?.code || '';
      const errMsg = (err?.message || '').toLowerCase();
      if (
        errCode !== 'auth/popup-closed-by-user' &&
        errCode !== 'auth/cancelled-popup-request' &&
        !errMsg.includes('cancelled-popup-request') &&
        !errMsg.includes('closed-by-user')
      ) {
        showToast(err?.message || 'Google sign-in failed. Please try again.', 'error');
      }
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    try {
      setDeviceLockStatus(null);
      clearVerifiedDeviceCache();
      await signOutUser();
      await clearAllNotesFromIDB();
      syncHub.stopSyncHub();
      setCurrentUser(null);
      setCachedUser(null);
      setCachedAuthUser(null);
      setUserProfile(null);

      // Explicitly reload state strictly from guest scope
      const guestTests = loadScopedTests(null);
      const guestAttempts = loadScopedAttempts(null);
      const guestSessions = loadAllScopedActiveSessions(null);
      setTests(guestTests);
      setAttempts(guestAttempts);
      setActiveSessionsMap(guestSessions);
      setActiveTestSession(loadScopedActiveSession(null));
      setEditingTest(null);
      setCurrentTest(null);
      loadedUserIdRef.current = null;
      prevUserIdRef.current = null;

      showToast('Signed out successfully. Switched to local device storage.', 'info');
    } catch (err: any) {
      showToast('Error signing out', 'error');
    }
  };

  // Test Runner Handlers
  const handleStartTest = async (
    test: MathTest, 
    mode: 'timed' | 'practice', 
    explicitOrigin?: Partial<NavigationOriginContext>
  ) => {
    captureOriginContext(explicitOrigin);
    const isGuest = isGuestUser(currentUser || cachedUser);
    const targetUid = currentUser?.uid || cachedUser?.uid || null;

    const isAssignedRemedial = (t: Partial<MathTest> | null | undefined) => {
      if (!t || !targetUid) return false;
      const asg = (t as any).remedialAssignment;
      if (asg && (asg.studentId === targetUid || asg.studentEmail === targetUid)) return true;
      if (t.authorId === targetUid) return true;
      try {
        const localAsgs = getAssignedRemedialTestsForStudent(targetUid);
        if (localAsgs.some((a) => a.id === t.id)) return true;
      } catch {}
      return false;
    };

    if (isGuest && isRemedialTest(test) && !isAssignedRemedial(test)) {
      showToast('Sign in required to access student-specific remedial tests.', 'warning');
      handleSignIn();
      return;
    }

    const targetBatchId = (test as any).batchId || selectedBatchId || null;
    const targetChunkId = (test as any).catalogChunkId || (test as any).chunkId || null;

    let fullTest = (test.questions && test.questions.length > 0)
      ? test
      : (await loadFullTestOnDemand(test.id, tests, targetUid, targetBatchId, targetChunkId)) || test;

    if (!fullTest.questions || fullTest.questions.length === 0) {
      const rehydrated = await loadFullTestOnDemand(test.id, tests, targetUid, targetBatchId, targetChunkId);
      if (rehydrated && rehydrated.questions && rehydrated.questions.length > 0) {
        fullTest = rehydrated;
      }
    }

    if (isGuest && isRemedialTest(fullTest) && !isAssignedRemedial(fullTest)) {
      showToast('Sign in required to access student-specific remedial tests.', 'warning');
      handleSignIn();
      return;
    }

    const existingSession = loadScopedActiveSession(targetUid, fullTest.id);

    // Verify if this session is truly an unfinished in-progress session with actual progress
    const hasAnswers = existingSession && existingSession.answers && Object.values(existingSession.answers).some((a) => a && a.selectedOption !== undefined && a.selectedOption !== null && String(a.selectedOption).trim() !== '');
    const hasMeaningfulTime = existingSession && (existingSession.elapsedTime || 0) > 5;
    const isValidInProgressSession = Boolean(
      existingSession && 
      existingSession.testId === fullTest.id && 
      existingSession.hasStarted && 
      (hasAnswers || hasMeaningfulTime)
    );

    // ONLY prompt resume if there is a real unfinished in-progress session for THIS EXACT TEST
    if (isValidInProgressSession && existingSession) {
      setActiveTestSession(existingSession);
      setPendingStartTest({ test: fullTest, mode });
      setShowResumeModal(true);
      return;
    }

    // No valid saved session -> clean any stale remnants and start fresh immediately!
    clearScopedActiveSession(targetUid, fullTest.id);
    clearScopedActiveSession(null, fullTest.id);
    clearScopedActiveSession('guest-user', fullTest.id);
    setActiveSessionsMap((prev) => {
      const next = { ...prev };
      delete next[fullTest.id];
      return next;
    });
    setActiveTestSession(null);
    setResumedSession(null);
    setCurrentTest(fullTest);
    setTestMode(mode);
    // Ensure TestRunner chunk is loaded while button spinner is active so Test Library never flashes
    await import('./components/TestRunner');
    setActiveTab('take-test');
  };

  const handleStartOmrTest = async (
    test: MathTest,
    initialTab: 'print' | 'scan' | 'keys' | 'review' = 'print',
    originContext?: any
  ) => {
    if (originContext) {
      testOriginContextRef.current = originContext;
    } else {
      captureOriginContext();
    }
    const isGuest = isGuestUser(currentUser || cachedUser);
    const targetUid = currentUser?.uid || cachedUser?.uid || null;

    const isAssignedRemedial = (t: Partial<MathTest> | null | undefined) => {
      if (!t || !targetUid) return false;
      const asg = (t as any).remedialAssignment;
      if (asg && (asg.studentId === targetUid || asg.studentEmail === targetUid)) return true;
      if (t.authorId === targetUid) return true;
      try {
        const localAsgs = getAssignedRemedialTestsForStudent(targetUid);
        if (localAsgs.some((a) => a.id === t.id)) return true;
      } catch {}
      return false;
    };

    if (isGuest && isRemedialTest(test) && !isAssignedRemedial(test)) {
      showToast('Sign in required to access student-specific remedial tests.', 'warning');
      handleSignIn();
      return;
    }

    const targetBatchId = (test as any).batchId || selectedBatchId || null;
    const targetChunkId = (test as any).catalogChunkId || (test as any).chunkId || null;

    let fullTest = (test.questions && test.questions.length > 0)
      ? test
      : (await loadFullTestOnDemand(test.id, tests, targetUid, targetBatchId, targetChunkId)) || test;

    if (!fullTest.questions || fullTest.questions.length === 0) {
      const rehydrated = await loadFullTestOnDemand(test.id, tests, targetUid, targetBatchId, targetChunkId);
      if (rehydrated && rehydrated.questions && rehydrated.questions.length > 0) {
        fullTest = rehydrated;
      }
    }

    if (isGuest && isRemedialTest(fullTest) && !isAssignedRemedial(fullTest)) {
      showToast('Sign in required to access student-specific remedial tests.', 'warning');
      handleSignIn();
      return;
    }

    setLastAttempt(null);
    setCurrentTest(fullTest);
    setOmrInitialTab(initialTab);
    setOmrSessionKey(`omr_${test.id}_${Date.now()}`);
    // Ensure OmrExamStudio chunk is loaded while button spinner is active so Test Library never flashes
    await import('./components/OmrExamStudio');
    setActiveTab('omr-test');
  };

  const handleResumeSession = async (specificTestId?: string) => {
    if (!testOriginContextRef.current) {
      captureOriginContext();
    }
    const isGuest = isGuestUser(currentUser || cachedUser);
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    const targetTestId = specificTestId || pendingStartTest?.test.id || activeTestSession?.testId;
    const session = (targetTestId ? loadScopedActiveSession(targetUid, targetTestId) : null) || activeTestSession;

    const isAssignedRemedial = (t: Partial<MathTest> | null | undefined) => {
      if (!t || !targetUid) return false;
      const asg = (t as any).remedialAssignment;
      if (asg && (asg.studentId === targetUid || asg.studentEmail === targetUid)) return true;
      if (t.authorId === targetUid) return true;
      try {
        const localAsgs = getAssignedRemedialTestsForStudent(targetUid);
        if (localAsgs.some((a) => a.id === t.id)) return true;
      } catch {}
      return false;
    };

    if (isGuest && session?.test && isRemedialTest(session.test) && !isAssignedRemedial(session.test)) {
      showToast('Sign in required to access student-specific remedial tests.', 'warning');
      handleSignIn();
      setShowResumeModal(false);
      setPendingStartTest(null);
      return;
    }

    if (session && session.test) {
      let testFromLib = tests.find((t) => t.id === session.testId) || session.test;
      if (!testFromLib.questions || testFromLib.questions.length === 0) {
        testFromLib = (await loadFullTestOnDemand(testFromLib.id, tests, targetUid, (testFromLib as any).batchId || selectedBatchId)) || testFromLib;
      }
      const hydratedSession: ActiveTestSession = {
        ...session,
        test: testFromLib,
      };

      setCurrentTest(testFromLib);
      setTestMode(session.mode);
      setResumedSession(hydratedSession);
      setActiveTab('take-test');
    } else if (pendingStartTest) {
      let fullPendingTest = pendingStartTest.test;
      if (!fullPendingTest.questions || fullPendingTest.questions.length === 0) {
        fullPendingTest = (await loadFullTestOnDemand(fullPendingTest.id, tests, targetUid, (fullPendingTest as any).batchId || selectedBatchId)) || fullPendingTest;
      }
      clearScopedActiveSession(targetUid, pendingStartTest.test.id);
      clearScopedActiveSession(null, pendingStartTest.test.id);
      clearScopedActiveSession('guest-user', pendingStartTest.test.id);
      setActiveSessionsMap((prev) => {
        const next = { ...prev };
        delete next[pendingStartTest.test.id];
        return next;
      });
      setActiveTestSession(null);
      setResumedSession(null);
      setCurrentTest(fullPendingTest);
      setTestMode(pendingStartTest.mode);
      setActiveTab('take-test');
    }
    setShowResumeModal(false);
    setPendingStartTest(null);
  };

  const handleStartNewTest = () => {
    if (!testOriginContextRef.current) {
      captureOriginContext();
    }
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    if (pendingStartTest) {
      clearScopedActiveSession(targetUid, pendingStartTest.test.id);
      clearScopedActiveSession(null, pendingStartTest.test.id);
      clearScopedActiveSession('guest-user', pendingStartTest.test.id);
      setActiveSessionsMap((prev) => {
        const next = { ...prev };
        delete next[pendingStartTest.test.id];
        return next;
      });
      setActiveTestSession(null);
      setResumedSession(null);
      setCurrentTest(pendingStartTest.test);
      setTestMode(pendingStartTest.mode);
      setActiveTab('take-test');
    }
    setShowResumeModal(false);
    setPendingStartTest(null);
  };

  const handleFinishTest = (attempt: TestAttempt) => {
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    clearScopedActiveSession(targetUid, attempt.testId);
    clearScopedActiveSession(null, attempt.testId);
    clearScopedActiveSession('guest-user', attempt.testId);
    setActiveSessionsMap((prev) => {
      const next = { ...prev };
      delete next[attempt.testId];
      return next;
    });
    setActiveTestSession(null);
    setResumedSession(null);
    setShowResumeModal(false);
    setPendingStartTest(null);

    // Determine authenticated identity
    const activeUid = (currentUser?.uid && currentUser.uid !== 'anonymous' && currentUser.uid !== 'guest-user')
      ? currentUser.uid
      : ((targetUid && targetUid !== 'anonymous' && targetUid !== 'guest-user') 
          ? targetUid 
          : (attempt.userId && attempt.userId !== 'anonymous' && attempt.userId !== 'guest-user' ? attempt.userId : null));

    const activeEmail = (currentUser?.email && currentUser.email.includes('@'))
      ? currentUser.email
      : (attempt.userEmail && attempt.userEmail.includes('@') ? attempt.userEmail : (cachedUser?.email || ''));

    const matchedSourceTest =
      (currentTest && currentTest.id === attempt.testId ? currentTest : null) ||
      ((attempt as any)?.test?.id === attempt.testId ? (attempt as any).test : null) ||
      tests.find((t) => t.id === attempt.testId) ||
      null;
    const resolvedPaperRev =
      attempt.paperRevision ||
      matchedSourceTest?.paperRevision ||
      1;
    const resolvedPaperSig =
      attempt.paperSignature ||
      matchedSourceTest?.paperSignature ||
      (matchedSourceTest?.questions?.length ? computePaperStructureSignature(matchedSourceTest.questions) : undefined);

    let resolvedBatchId: string | undefined =
      (attempt as any).batchId ||
      (currentTest as any)?.batchId ||
      (attempt as any)?.test?.batchId ||
      publishedAppTests.find((t) => t.id === attempt.testId)?.batchId ||
      undefined;
    if (!resolvedBatchId) {
      try {
        const rawBt = secureStorage.getItem('elevatelabs_batch_tests_v2');
        const parsedBt = rawBt ? JSON.parse(rawBt) : [];
        const matchBt = Array.isArray(parsedBt)
          ? parsedBt.find((bt: any) => bt && (bt.testId === attempt.testId || bt.id === attempt.testId) && bt.batchId)
          : null;
        if (matchBt?.batchId) resolvedBatchId = String(matchBt.batchId);
      } catch {}
    }

    const validatedAttempt: TestAttempt = {
      ...attempt,
      ...(resolvedBatchId ? { batchId: resolvedBatchId } : {}),
      userId: activeUid || 'guest-user',
      userEmail: activeEmail,
      userName: attempt.userName || currentUser?.displayName || activeEmail.split('@')[0] || 'Learner',
      paperRevision: resolvedPaperRev,
      ...(resolvedPaperSig ? { paperSignature: resolvedPaperSig } : {}),
      workspaceId:
        attempt.workspaceId ||
        currentTest?.workspaceId ||
        (attempt as any)?.test?.workspaceId ||
        getActiveAppInstituteIdOrPrimary(),
    };

    // Compute pruned attempts (keeping only First Attempt and Latest Attempt per testId + paperRevision)
    const storageUid = activeUid || null;
    const currentScoped = loadScopedAttempts(storageUid);
    const rawList = [validatedAttempt, ...currentScoped.filter((p) => p.id !== validatedAttempt.id)];
    const { pruned } = pruneAttemptsToFirstAndLast(rawList);

    // Add to local state immediately and sync via local coordinator & syncHub (both online and OMR mode)
    setAttempts(pruned);
    setLastAttempt(validatedAttempt);
    if ((attempt as any)?.test && Array.isArray((attempt as any).test.questions) && (attempt as any).test.questions.length > 0) {
      setCurrentTest((attempt as any).test);
    }
    syncHub.addAttempt(validatedAttempt);

    // Update local userProfile immediately so test detail modal and stats refresh without lag
    // Keyed strictly by testId + paperRevision so identical titles never collide
    const safeKey = getTestHistoryStorageKey(validatedAttempt.testId || 'test', validatedAttempt.paperRevision, resolvedBatchId || null);
    const isRemedialAttempt = Boolean(validatedAttempt.testId && validatedAttempt.testId.startsWith('remedial_'));
    setUserProfile((prev) => {
      if (!prev) return prev;
      const currentHistories = prev.testHistories || {};
      const allHistories = (Object.values(currentHistories) as (TestHistoryEntry | undefined)[]) || [];
      const existingEntry =
        currentHistories[safeKey] ||
        allHistories.find(
          (e) =>
            e?.testId === validatedAttempt.testId &&
            (e?.paperRevision || 1) === (validatedAttempt.paperRevision || 1)
        );
      const firstAtt = existingEntry?.firstAttempt || validatedAttempt;
      const newCount = (existingEntry?.attemptCount || 0) + 1;

      return {
        ...prev,
        testHistories: {
          ...currentHistories,
          [safeKey]: {
            testId: validatedAttempt.testId,
            testTitle: validatedAttempt.testTitle || '',
            paperRevision: validatedAttempt.paperRevision || 1,
            ...(validatedAttempt.paperSignature ? { paperSignature: validatedAttempt.paperSignature } : {}),
            firstAttempt: firstAtt,
            lastAttempt: validatedAttempt,
            attemptCount: newCount,
            updatedAt: new Date().toISOString(),
          },
        },
        ...(isRemedialAttempt
          ? {
              completedRemedialIds: {
                ...(prev.completedRemedialIds || {}),
                [validatedAttempt.testId]: {
                  score: validatedAttempt.score,
                  percentage: validatedAttempt.percentage || 0,
                  completedAt: validatedAttempt.completedAt || new Date().toISOString(),
                },
              },
            }
          : {}),
      };
    });

    // Save to scoped storage immediately (local device persistence)
    saveScopedAttempts(storageUid, pruned);

    // Sync leaderboard ranking (local + cloud)
    syncLeaderboardEntry(validatedAttempt, activeUid).catch(console.warn);

    // Direct real-time write to Firebase for authenticated users
    if (activeUid && activeUid !== 'anonymous' && activeUid !== 'guest-user') {
      saveAttemptToFirestore(validatedAttempt, activeUid).catch(console.warn);
    }

    // If this was an assigned adaptive remedial test, mark it as completed
    if (validatedAttempt.testId && validatedAttempt.testId.startsWith('remedial_')) {
      markRemedialTestCompleted(
        validatedAttempt.testId,
        activeUid || 'student-demo',
        validatedAttempt.score,
        validatedAttempt.percentage || 0
      );
    }

    const isOmr = attempt.attemptMode === 'omr' || isAttemptOmrMode(attempt) || activeTab === 'omr-test';
    if (isOmr) {
      // Stay on the OMR scanned page! Do NOT switch to online results view!
      showToast(`OMR Attempt Saved & Synced! Score: ${attempt.percentage}%`, attempt.passed ? 'success' : 'info');
      return;
    }

    if (testOriginContext) {
      setReturnTabAfterResults(testOriginContext.tab);
    }
    // Clean 'take-test' and 'results' from tab history so user cannot navigate back into an already completed test
    setTabHistory((prev) => prev.filter((t) => t !== 'take-test' && t !== 'results'));
    setActiveTab('results');
    showToast(`Test completed! Your score: ${attempt.percentage}%`, attempt.passed ? 'success' : 'info');
  };

  const handleExitTest = () => {
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    const allSessions = loadAllScopedActiveSessions(targetUid);
    setActiveSessionsMap(allSessions);
    setActiveTestSession(loadScopedActiveSession(targetUid));
    setResumedSession(null);
    setCurrentTest(null);

    // Clean 'take-test' and 'results' from tab history so user cannot navigate back into an already exited test
    setTabHistory((prev) => prev.filter((t) => t !== 'take-test' && t !== 'results'));

    const origin = testOriginContextRef.current || testOriginContext;
    if (origin) {
      if (origin.batchId !== undefined) {
        setSelectedBatchId(origin.batchId);
      }
      if (origin.chapterId !== undefined) {
        setSelectedChapterId(origin.chapterId);
      }
      if (origin.lectureId !== undefined) {
        setSelectedLectureId(origin.lectureId);
      }
      if (origin.folderTab) {
        setSelectedFolderTab(origin.folderTab);
      }
      setActiveTab(origin.tab);
    } else {
      goBack();
    }
  };

  // Test Editor Handlers
  const handleCreateNew = () => {
    setEditingTest(null);
    setEditorAiPromptOpen(false);
    setActiveTab('create');
  };

  const handleEditTest = async (test: MathTest, options?: { openAiPrompt?: boolean }) => {
    const isMaster = isMasterUser(currentUser || cachedUser);
    if (!isMaster && !isUserPersonalTest(test)) {
      console.warn('Unauthorized: Students cannot edit institutional, batch, or remedial tests:', test.id);
      return;
    }
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    const fullTest = (test.questions && test.questions.length > 0)
      ? test
      : (await loadFullTestOnDemand(test.id, tests, targetUid)) || test;
    setEditingTest(fullTest);
    setEditorAiPromptOpen(Boolean(options?.openAiPrompt));
    setActiveTab('create');
  };

  const handleSaveTest = async (
    test: MathTest,
    saveOptions?: { mode?: 'local_only' | 'revise' | 'new_session'; targetBatchIds?: string[] }
  ) => {
    const isMaster = isMasterUser(currentUser || cachedUser);
    const existingTest = tests.find((t) => t.id === test.id);
    // If a student loads an institutional/batch test in Test Creator Studio and saves,
    // fork it into a safe personal copy so they can customize & keep it without modifying the original.
    if (existingTest && !isMaster && !isUserPersonalTest(existingTest)) {
      test = {
        ...test,
        id: `test_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        title: test.title?.includes('(My Copy)') ? test.title : `${test.title || 'Assessment'} (My Copy)`,
        batchId: undefined,
        workspaceId: undefined,
        ownerEmail: undefined,
        createdAt: new Date().toISOString(),
      };
      delete (test as any).isMasterTest;
      delete (test as any).isOfficial;
      delete (test as any).publishedToStudents;
    }
    const targetUid = currentUser?.uid || cachedUser?.uid || auth.currentUser?.uid || null;
    const isAuthenticUser = Boolean(targetUid && targetUid !== 'anonymous' && targetUid !== 'guest-user');

    // Author ID must be targetUid if the user is authenticated so that it matches Firestore queries
    // (where('authorId', '==', userId)) and propagates seamlessly across all user devices.
    const finalAuthorId = isAuthenticUser
      ? targetUid!
      : ((test.authorId && test.authorId !== 'anonymous' && test.authorId !== 'guest-user' && test.authorId !== 'local-user' && test.authorId !== 'system' && test.authorId !== 'custom-user')
          ? test.authorId
          : 'anonymous');

    const activeWs = isMaster ? getActiveWorkspaceForUser(currentUser?.email || cachedUser?.email) : null;
    const normalizedQs = normalizeQuestions(Array.isArray(test.questions) ? test.questions : []);
    const computedVersion = test.paperSignature && test.paperRevision
      ? { paperSignature: test.paperSignature, paperRevision: test.paperRevision }
      : resolveTestPaperVersion(normalizedQs, existingTest);

    let validatedTest: MathTest = {
      ...test,
      authorId: finalAuthorId,
      authorName: test.authorName || currentUser?.displayName || currentUser?.email?.split('@')[0] || 'Teacher',
      authorEmail: currentUser?.email || cachedUser?.email || '',
      isPublic: true,
      id: test.id || `test_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      createdAt: test.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      questions: normalizedQs,
      paperSignature: computedVersion.paperSignature,
      paperRevision: computedVersion.paperRevision,
      testCode: (!test.testCode || isJsonFormat(test.testCode)) ? formatTestToText(test) : test.testCode,
      workspaceId: test.workspaceId || (isMaster ? activeWs?.id : undefined) || getActiveAppInstituteIdOrPrimary(),
      ...(isMaster ? {
        ownerEmail: test.ownerEmail || activeWs?.ownerEmail || (currentUser?.email || cachedUser?.email || '').toLowerCase(),
      } : {}),
    };

    // Auto-compress heavy diagram payloads if document approaches Firestore 1MB limits
    try {
      validatedTest = await optimizeTestForFirestore(validatedTest);
    } catch (e) {
      console.warn('Image optimization skipped on save:', e);
    }

    // Unmark from deleted storage if it was previously marked as deleted
    unmarkTestAsDeletedInScopedStorage(targetUid, validatedTest.id);
    syncHub.addOrUpdateTest(validatedTest);

    // Update local state immediately (0ms instant optimistic update)
    setTests((prev) => {
      const exists = prev.some((t) => t.id === validatedTest.id);
      const updated = exists ? prev.map((t) => (t.id === validatedTest.id ? validatedTest : t)) : [validatedTest, ...prev];
      lastSavedTestsRef.current = updated;
      setTimeout(() => {
        saveScopedTests(targetUid, updated);
      }, 0);
      return updated;
    });

    setEditingTest(validatedTest);
    // If this is a Step-1 local-only preservation save, persist to local system library only
    if (saveOptions?.mode === 'local_only') {
      return;
    }

    // Collect all batches where this test is linked so revisions & new sessions fan out to every batch
    const sourceTestId = getSourceTestId(validatedTest);
    const linkedBatchRecords: Array<{ batchId: string; instanceId: string; card?: any }> = [];
    const explicitBatchSet = new Set<string>(
      Array.isArray(saveOptions?.targetBatchIds) ? saveOptions!.targetBatchIds.filter(Boolean) : []
    );
    try {
      const rawBt = secureStorage.getItem('elevatelabs_batch_tests_v2');
      const parsedBt = rawBt ? JSON.parse(rawBt) : [];
      if (Array.isArray(parsedBt)) {
        parsedBt.forEach((bt: any) => {
          if (!bt || !bt.batchId) return;
          const bId = String(bt.batchId);
          const scopedId = getBatchScopedTestId(bId, sourceTestId);
          const matchesBt =
            bt.originalTestId === sourceTestId ||
            bt.testId === sourceTestId ||
            bt.id === sourceTestId ||
            bt.testId === scopedId ||
            bt.id === scopedId ||
            bt.testId === validatedTest.id ||
            bt.id === validatedTest.id;
          if (matchesBt) {
            if (explicitBatchSet.size === 0 || explicitBatchSet.has(bId)) {
              if (!linkedBatchRecords.some((r) => r.batchId === bId)) {
                const instanceId = String(bt.testId || bt.id || scopedId);
                linkedBatchRecords.push({ batchId: bId, instanceId, card: bt });
              }
            }
          }
        });
      }
    } catch {}
    explicitBatchSet.forEach((bId) => {
      if (!linkedBatchRecords.some((r) => r.batchId === bId)) {
        linkedBatchRecords.push({ batchId: bId, instanceId: getBatchScopedTestId(bId, sourceTestId) });
      }
    });
    if ((validatedTest as any).batchId && !linkedBatchRecords.some((r) => r.batchId === (validatedTest as any).batchId)) {
      const bId = String((validatedTest as any).batchId);
      linkedBatchRecords.push({ batchId: bId, instanceId: getBatchScopedTestId(bId, sourceTestId) });
    }

    // If this save is an in-place revision, recompute edge leaderboard & local attempts across all linked batches
    const isNewSessionSave = saveOptions?.mode === 'new_session';
    const isInPlaceRevision =
      !isNewSessionSave &&
      (saveOptions?.mode === 'revise' ||
        (Boolean(existingTest) &&
          (validatedTest.revisionNumber || 1) > (existingTest?.revisionNumber || 1) &&
          (validatedTest.paperRevision || 1) === (existingTest?.paperRevision || 1)));

    if (isNewSessionSave) {
      // Clear any stale in-progress session across library + all batch instances so students start cleanly
      const sessionKeysToClear = Array.from(
        new Set([validatedTest.id, sourceTestId, ...linkedBatchRecords.map((r) => r.instanceId)])
      );
      sessionKeysToClear.forEach((sid) => {
        clearScopedActiveSession(targetUid, sid);
        clearScopedActiveSession(null, sid);
      });
      setActiveSessionsMap((prev) => {
        let changed = false;
        const next = { ...prev };
        sessionKeysToClear.forEach((sid) => {
          if (next[sid]) {
            delete next[sid];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    }

    if (isInPlaceRevision) {
      import('./lib/cloudflareApiClient').then(({ cfRegradeLeaderboard }) => {
        const targets: Array<{ testId: string; batchId: string | null }> = [
          { testId: sourceTestId, batchId: null },
          ...linkedBatchRecords.map((r) => ({ testId: r.instanceId, batchId: r.batchId })),
        ];
        targets.forEach(({ testId: tId, batchId: bId }) => {
          const canonicalId = getStrictLeaderboardId(tId, validatedTest.paperRevision, bId);
          cfRegradeLeaderboard(
            canonicalId,
            validatedTest.questions,
            validatedTest.revisionNumber || 1,
            validatedTest.workspaceId
          ).catch(() => {});
        });
      }).catch(() => {});
      setAttempts((prevAttempts) => {
        let changed = false;
        const nextAttempts = prevAttempts.map((att) => {
          const attBatchId = (att as any).batchId || null;
          const batchCandidateTest = attBatchId
            ? { ...validatedTest, id: getBatchScopedTestId(attBatchId, sourceTestId), batchId: attBatchId }
            : validatedTest;
          if (
            doesAttemptBelongToTestPaper(att, validatedTest) ||
            doesAttemptBelongToTestPaper(att, batchCandidateTest)
          ) {
            changed = true;
            return regradeAttemptFromRevisedTest(att, validatedTest);
          }
          return att;
        });
        if (!changed) return prevAttempts;
        lastSavedAttemptsRef.current = nextAttempts;
        setTimeout(() => saveScopedAttempts(targetUid, nextAttempts), 0);
        return nextAttempts;
      });
    }

    // Direct real-time write to Firebase for authenticated users
    if (isAuthenticUser) {
      saveTestToFirestore(validatedTest, targetUid).catch(console.warn);
    }

    // Master / Cloud Authoritative Propagation:
    // When Master user saves a test, or when an official/master test is saved,
    // propagate full paper & layout changes to global published tests AND all linked batches (Firestore + D1)
    if (isMaster || (validatedTest as any).isMasterTest || (validatedTest as any).publishedToStudents) {
      publishMasterTest(validatedTest).catch(console.warn);
      if (linkedBatchRecords.length > 0) {
        Promise.all([
          import('./lib/batchCloudSync'),
          import('./lib/cloudflareApiClient'),
          import('./config/featureSwitches'),
        ]).then(([bcs, cf, ff]) => {
          linkedBatchRecords.forEach(({ batchId: bId, instanceId, card }) => {
            const updatedCard = {
              ...(card || {}),
              id: instanceId,
              testId: instanceId,
              originalTestId: sourceTestId,
              batchId: bId,
              title: validatedTest.title,
              topic: validatedTest.topic,
              difficulty: validatedTest.difficulty,
              timeLimitMinutes: validatedTest.timeLimitMinutes,
              time: validatedTest.timeLimitMinutes,
              durationMinutes: validatedTest.timeLimitMinutes,
              questionCount: validatedTest.questions?.length || 0,
              passingScorePercentage: validatedTest.passingScorePercentage || 40,
              revisionNumber: validatedTest.revisionNumber || 1,
              paperRevision: validatedTest.paperRevision || 1,
              updatedAt: new Date().toISOString(),
            };
            const batchPaper = {
              ...(validatedTest as any),
              id: instanceId,
              testId: instanceId,
              originalTestId: sourceTestId,
              batchId: bId,
              questions: validatedTest.questions || [],
            };
            try {
              secureStorage.setItem(`batch_${bId}_test_${instanceId}`, JSON.stringify(batchPaper));
            } catch {}
            bcs.syncBatchTestToFirestore(bId, {
              ...updatedCard,
              questions: validatedTest.questions || [],
            }).catch(() => {});
            if (ff.isFeatureEnabled('CLOUDFLARE_CATALOGS_D1') && cf.isCloudflareApiConfigured()) {
              cf.cfPublishCatalogTest({
                batchId: bId,
                workspaceId: validatedTest.workspaceId || 'primary',
                test: batchPaper,
                card: updatedCard,
              }).catch(() => {});
            }
          });
        }).catch(() => {});
      }
    }
    if (isMaster) {
      syncWorkspaceTestToCloud(validatedTest.workspaceId || PRIMARY_WORKSPACE_ID, validatedTest).catch(console.warn);
    }

    // Real-Time Batch Propagation:
    // Sync updated questions and question paper layouts across all batches that include this test
    try {
      const targetBatchIds = new Set<string>();
      const batchTestMetaByBatch = new Map<string, any>();

      const rawBatchTests =
        secureStorage.getItem('elevatelabs_batch_tests_v2') ||
        secureStorage.getItem('math_mock_lms_batch_tests');
      if (rawBatchTests) {
        const batchTestsList = JSON.parse(rawBatchTests);
        if (Array.isArray(batchTestsList)) {
          batchTestsList.forEach((bt: any) => {
            const btId = bt?.testId || bt?.id;
            const origId = bt?.originalTestId;
            const scopedId = bt?.batchId ? getBatchScopedTestId(String(bt.batchId), sourceTestId) : '';
            if (
              bt?.batchId &&
              (btId === validatedTest.id ||
                btId === sourceTestId ||
                btId === scopedId ||
                origId === sourceTestId ||
                origId === validatedTest.id ||
                (bt.title && validatedTest.title && bt.title.trim().toLowerCase() === validatedTest.title.trim().toLowerCase()))
            ) {
              targetBatchIds.add(bt.batchId);
              batchTestMetaByBatch.set(bt.batchId, bt);
            }
          });
        }
      }

      const rawChapters = secureStorage.getItem('elevatelabs_chapters_v2');
      if (rawChapters) {
        const chaptersList = JSON.parse(rawChapters);
        if (Array.isArray(chaptersList)) {
          chaptersList.forEach((ch: any) => {
            if (ch?.batchId && Array.isArray(ch.testIds)) {
              const scopedId = getBatchScopedTestId(String(ch.batchId), sourceTestId);
              if (ch.testIds.includes(validatedTest.id) || ch.testIds.includes(sourceTestId) || ch.testIds.includes(scopedId)) {
                targetBatchIds.add(ch.batchId);
              }
            }
          });
        }
      }

      if (validatedTest.batchId) {
        targetBatchIds.add(validatedTest.batchId);
      }

      // Fallback for fresh browsers/devices where localStorage batch cache hasn't been loaded yet:
      // Discover linked batches directly from Firestore so edits still propagate to all published batches.
      if (isMaster && isAuthenticUser && (!rawBatchTests || !rawChapters)) {
        try {
          const remoteBatches = await fetchBatchesFromFirestore();
          await Promise.all(
            (remoteBatches || []).map(async (b) => {
              if (!b?.id || targetBatchIds.has(b.id)) return;
              const bTests = await fetchBatchTestsFromFirestore(b.id).catch(() => []);
              const matched = (bTests || []).find((bt: any) => {
                const btId = bt?.testId || bt?.id;
                const origId = bt?.originalTestId;
                return (
                  btId === validatedTest.id ||
                  origId === validatedTest.id ||
                  (bt?.title && validatedTest.title && bt.title.trim().toLowerCase() === validatedTest.title.trim().toLowerCase())
                );
              });
              if (matched) {
                targetBatchIds.add(b.id);
                batchTestMetaByBatch.set(b.id, matched);
              }
            })
          );
        } catch (err) {
          console.warn('Firestore batch discovery fallback failed:', err);
        }
      }

      targetBatchIds.forEach((bId) => {
        if (explicitBatchSet.size > 0 && !explicitBatchSet.has(bId)) return;
        const existingMeta = batchTestMetaByBatch.get(bId) || {};
        const preservedBatchDocId = existingMeta.id || getBatchScopedTestId(bId, sourceTestId);
        const preservedTestId = existingMeta.testId || getBatchScopedTestId(bId, sourceTestId);
        const batchPayload = {
          ...existingMeta,
          ...validatedTest,
          id: preservedBatchDocId,
          testId: preservedTestId,
          originalTestId: existingMeta.originalTestId || sourceTestId,
          batchId: bId,
          timeLimitMinutes: validatedTest.timeLimitMinutes || validatedTest.time || existingMeta.timeLimitMinutes || 25,
          questionCount: validatedTest.questions?.length || existingMeta.questionCount || 0,
        };
        syncBatchTestToFirestore(bId, batchPayload).catch(console.warn);
        publishTestToBatchCatalog(bId, { ...validatedTest, originalTestId: sourceTestId } as MathTest).catch(console.warn);
      });

      // Update local batch_tests cache in-place so local state immediately reflects updated layout/questions
      if (rawBatchTests && targetBatchIds.size > 0) {
        try {
          const batchTestsList = JSON.parse(rawBatchTests);
          if (Array.isArray(batchTestsList)) {
            const updatedBatchTests = batchTestsList.map((bt: any) => {
              const btId = bt?.testId || bt?.id;
              const origId = bt?.originalTestId;
              const scopedId = bt?.batchId ? getBatchScopedTestId(String(bt.batchId), sourceTestId) : '';
              if (
                bt?.batchId &&
                targetBatchIds.has(bt.batchId) &&
                (explicitBatchSet.size === 0 || explicitBatchSet.has(bt.batchId)) &&
                (btId === validatedTest.id ||
                  btId === sourceTestId ||
                  btId === scopedId ||
                  origId === sourceTestId ||
                  origId === validatedTest.id ||
                  (bt.title && validatedTest.title && bt.title.trim().toLowerCase() === validatedTest.title.trim().toLowerCase()))
              ) {
                return {
                  ...bt,
                  ...validatedTest,
                  id: bt.id || scopedId || validatedTest.id,
                  testId: bt.testId || scopedId || validatedTest.id,
                  originalTestId: bt.originalTestId || sourceTestId,
                  batchId: bt.batchId,
                  updatedAt: validatedTest.updatedAt,
                };
              }
              return bt;
            });
            secureStorage.setItem('elevatelabs_batch_tests_v2', JSON.stringify(updatedBatchTests));
          }
        } catch {}
      }

      if (targetBatchIds.size > 0) {
        touchBatchCatalogBeacon().catch(() => {});
      }
    } catch (e) {
      console.warn('Batch propagation skipped:', e);
    }

    // Broadcast real-time update event so any active views/subscribers reload immediately
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('tests-published-updated', { detail: { testId: validatedTest.id, isPublished: true } }));
      window.dispatchEvent(new CustomEvent('batch-tests-updated', { detail: { testId: validatedTest.id, test: validatedTest } }));
    }

    // Stay in test creation studio stage
    showToast(`Test "${validatedTest.title}" saved successfully!`, 'success');
  };

  const handleConfirmAddImportedTest = useCallback((testToAdd: MathTest, startImmediately: boolean) => {
    handleSaveTest(testToAdd);
    setPendingImportedTest(null);

    if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
      window.history.replaceState({}, '', window.location.pathname);
    }

    if (startImmediately) {
      handleStartTest(testToAdd, 'timed');
    } else {
      setActiveTab('tests');
    }
  }, [handleSaveTest, handleStartTest, setActiveTab]);

  const handleDeleteTest = (testId: string) => {
    const isMaster = isMasterUser(currentUser || cachedUser);
    const activeWs = getActiveWorkspaceForUser(currentUser?.email || cachedUser?.email);
    const targetTest = tests.find((t) => t.id === testId);
    const isWorkspaceAdmin = Boolean(
      activeWs &&
        (!targetTest?.workspaceId || targetTest.workspaceId === activeWs.id)
    );
    if (!isMaster && !isWorkspaceAdmin && targetTest && !isUserPersonalTest(targetTest)) {
      console.warn('Unauthorized: Students cannot delete institutional, batch, or remedial tests:', testId);
      showToast('Only admins or test owners can delete institutional tests.', 'error');
      return;
    }
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    // Mark as deleted in scoped storage and guest fallback so it stays deleted even on page reload or sample re-hydration
    markTestAsDeletedInScopedStorage(targetUid, testId);
    smartCoordinator.recordTest({ id: testId } as MathTest, targetUid, 'delete');
    syncHub.deleteTest(testId);
    if (targetUid && targetUid !== 'anonymous' && targetUid !== 'guest-user') {
      deleteTestFromFirestore(testId, targetUid, targetTest?.workspaceId || activeWs?.id).catch(() => {});
    }
    if (isMaster || isWorkspaceAdmin) {
      unpublishMasterTest(testId).catch(() => {});
    }

    clearScopedActiveSession(targetUid, testId);
    setActiveSessionsMap((prev) => {
      const next = { ...prev };
      delete next[testId];
      return next;
    });
    setTests((prev) => {
      const updated = prev.filter((t) => t.id !== testId);
      lastSavedTestsRef.current = updated;
      setTimeout(() => {
        saveScopedTests(targetUid, updated);
      }, 0);
      return updated;
    });

    showToast('Test removed from your library.', 'info');
  };

  const handleClearAttempts = () => {
    setAttempts([]);
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    saveScopedAttempts(targetUid, []);
    showToast('Test attempt history cleared.', 'info');
  };

  // JSON Import & Export Handlers
  const handleImportTests = (imported: MathTest[]) => {
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    imported.forEach((t) => {
      if (t.id) {
        unmarkTestAsDeletedInScopedStorage(targetUid, t.id);
        if (targetUid && targetUid !== 'anonymous' && targetUid !== 'guest-user') {
          unmarkDeletedTestInFirestore(t.id, targetUid).catch(() => {});
        }
      }
    });

    imported.forEach((t) => {
      const validated: MathTest = {
        ...t,
        authorId: targetUid || 'anonymous',
        authorName: currentUser?.displayName || currentUser?.email?.split('@')[0] || 'User',
        testCode: (!t.testCode || isJsonFormat(t.testCode)) ? formatTestToText(t) : t.testCode,
      };
      syncHub.addOrUpdateTest(validated);
      if (targetUid && targetUid !== 'anonymous' && targetUid !== 'guest-user') {
        saveTestToFirestore(validated, targetUid).catch(console.warn);
      }
    });

    setTests((prev) => {
      const testMap = new Map<string, MathTest>();
      prev.forEach((t) => testMap.set(t.id, t));
      imported.forEach((t) => testMap.set(t.id, t));
      const updated = Array.from(testMap.values());
      lastSavedTestsRef.current = updated;
      setTimeout(() => {
        saveScopedTests(targetUid, updated);
      }, 0);
      return updated;
    });

    // Stay at Test Studio ('create') if already there or importing into studio
    if (activeTab === 'create') {
      if (imported.length > 0) {
        setEditingTest(imported[0]);
      }
    } else {
      // If triggered from elsewhere, stay on current tab or test studio as appropriate
    }
    showToast(`Successfully imported ${imported.length} math test${imported.length > 1 ? 's' : ''}!`, 'success');
  };

  const handleExtractPhotoSuccess = (extractedTest: MathTest) => {
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    const validated: MathTest = {
      ...extractedTest,
      authorId: targetUid || 'anonymous',
      authorName: currentUser?.displayName || currentUser?.email?.split('@')[0] || 'Teacher',
      testCode: (!extractedTest.testCode || isJsonFormat(extractedTest.testCode)) ? formatTestToText(extractedTest) : extractedTest.testCode,
    };
    syncHub.addOrUpdateTest(validated);
    if (targetUid && targetUid !== 'anonymous' && targetUid !== 'guest-user') {
      saveTestToFirestore(validated, targetUid).catch(console.warn);
    }
    setTests((prev) => [validated, ...prev]);
    setEditingTest(validated);
    setActiveTab('create');
    showToast(`Extracted ${validated.questions.length} math questions from photo scan!`, 'success');
  };

  const handleExportJson = async (test: MathTest, format: 'txt' | 'json' = 'txt') => {
    let exportTest = test;
    if (!Array.isArray(exportTest.questions) || exportTest.questions.length === 0) {
      const targetUid = currentUser?.uid || cachedUser?.uid || null;
      const hydrated = await loadFullTestOnDemand(
        test.id,
        tests,
        targetUid,
        (test as any).batchId || null,
        (test as any).catalogChunkId || (test as any).chunkId || null
      );
      if (hydrated && Array.isArray(hydrated.questions) && hydrated.questions.length > 0) {
        exportTest = hydrated;
      }
    }
    const safeTitle = exportTest.title.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    if (format === 'json') {
      const jsonStr = JSON.stringify(exportTest, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      triggerBlobDownload(blob, `${safeTitle || 'math-test'}.json`);
      showToast(`Exported "${exportTest.title}" as JSON file`, 'info');
    } else {
      const textContent = formatTestToText(exportTest);
      const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
      triggerBlobDownload(blob, `${safeTitle || 'math-test'}.txt`);
      showToast(`Exported "${exportTest.title}" as .txt file`, 'info');
    }
  };

  // Analytics View Action
  const handleViewAttemptResult = async (attempt: TestAttempt) => {
    captureOriginContext();
    const targetUid = currentUser?.uid || cachedUser?.uid || null;
    const foundTest = tests.find((t) => t.id === attempt.testId);
    let targetTest: MathTest | null = (attempt as any)?.test && Array.isArray((attempt as any).test.questions) && (attempt as any).test.questions.length > 0
      ? (attempt as any).test
      : (foundTest || null);

    // If candidate test is missing or stripped of questions in catalog pointer, rehydrate on-demand
    if (!targetTest || !targetTest.questions || targetTest.questions.length === 0) {
      try {
        const rehydrated = await loadFullTestOnDemand(
          attempt.testId,
          tests,
          targetUid,
          (attempt as any).batchId || (targetTest as any)?.batchId
        );
        if (rehydrated && Array.isArray(rehydrated.questions) && rehydrated.questions.length > 0) {
          targetTest = rehydrated;
        }
      } catch (err) {
        console.warn('Failed to load full test on demand for attempt view:', err);
      }
    }

    if (!targetTest) {
      // Create minimal fallback test structure from attempt
      targetTest = {
        id: attempt.testId,
        title: attempt.testTitle,
        description: 'Completed mock test assessment',
        topic: attempt.testTopic,
        difficulty: 'Medium',
        timeLimitMinutes: 0,
        passingScorePercentage: 60,
        authorId: 'archived',
        authorName: 'Math Mock',
        isPublic: true,
        questions: Object.values(attempt.answers || {}).map((ans, idx) => ({
          id: ans.questionId,
          text: `Question #${idx + 1}`,
          type: 'mcq',
          options: [ans.selectedOption || 'Option A'],
          correctAnswer: ans.selectedOption || 'Option A',
          explanation: 'Refer to original exam rubric for full derivation.',
          points: 1,
        })),
        createdAt: attempt.createdAt,
        updatedAt: attempt.completedAt,
      };
    }
    setCurrentTest(targetTest);
    setLastAttempt(attempt);

    if (activeTab !== 'results' && activeTab !== 'omr-test') {
      setReturnTabAfterResults(activeTab);
    }

    const isOmr = isAttemptOmrMode(attempt);
    if (isOmr) {
      await import('./components/OmrExamStudio');
      setOmrInitialTab('scan');
      setOmrSessionKey(`omr_review_${attempt.id}`);
      setActiveTab('omr-test');
    } else {
      await import('./components/TestResultView');
      setActiveTab('results');
    }
  };

  const handleRetakeTestFromId = (testId: string) => {
    const found = tests.find((t) => t.id === testId);
    if (found) {
      handleStartTest(found, 'timed');
    } else {
      showToast('Original test was deleted or unavailable.', 'error');
    }
  };

  const [appStoreRoute, setAppStoreRoute] = useState<{ active: boolean; slug: string | null }>(() => {
    if (typeof window === 'undefined' || APP_BRAND.isLockedApk || isNativeAndroid()) {
      return { active: false, slug: null };
    }
    const p = window.location.pathname;
    if (p === '/apps' || p === '/apps/') return { active: true, slug: null };
    if (p.startsWith('/apps/')) return { active: true, slug: decodeURIComponent(p.slice('/apps/'.length)).replace(/\/+$/, '') || null };
    return { active: false, slug: null };
  });

  useEffect(() => {
    if (typeof window === 'undefined' || APP_BRAND.isLockedApk || isNativeAndroid()) return;
    const onPop = () => {
      const p = window.location.pathname;
      if (p === '/apps' || p === '/apps/') setAppStoreRoute({ active: true, slug: null });
      else if (p.startsWith('/apps/')) {
        setAppStoreRoute({ active: true, slug: decodeURIComponent(p.slice('/apps/'.length)).replace(/\/+$/, '') || null });
      } else {
        setAppStoreRoute({ active: false, slug: null });
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigateToAppStore = useCallback((slug: string | null) => {
    const targetPath = slug ? `/apps/${encodeURIComponent(slug)}` : '/apps';
    try {
      window.history.pushState({}, '', targetPath);
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    } catch {}
    setAppStoreRoute({ active: true, slug });
  }, []);

  const navigateBackFromAppStore = useCallback(() => {
    try {
      window.history.pushState({}, '', '/');
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    } catch {}
    setAppStoreRoute({ active: false, slug: null });
  }, []);

  // Silently backfill existing enrolled/user emails into email_directory when an Admin opens the Web Console
  useEffect(() => {
    if (!currentUser || isGuestUser(currentUser)) return;
    const activeInstId = selectedInstituteId || PRIMARY_WORKSPACE_ID;
    if (!isMasterUser(currentUser, activeInstId)) return;
    import('./lib/tenantFirebase')
      .then(({ backfillEmailDirectoryForCurrentInstitute }) =>
        backfillEmailDirectoryForCurrentInstitute(activeInstId)
      )
      .catch(() => {});
  }, [currentUser, selectedInstituteId]);

  // Local-only OMR cross-device print benchmark route (?omr_benchmark=1 | 2 | 3)
  const benchmarkCase =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname.startsWith('192.168.'))
      ? new URLSearchParams(window.location.search).get('omr_benchmark')
      : null;
  const isLocalBenchmark = Boolean(benchmarkCase);

  const omrBenchmarkTest = React.useMemo<MathTest | null>(() => {
    if (!isLocalBenchmark) return null;
    const topics = ['Algebra', 'Calculus', 'Trigonometry', 'Geometry', 'Matrices and Determinants'];
    if (benchmarkCase === '2') {
      const questions = Array.from({ length: 60 }, (_, i) => {
        const n = i + 1;
        return {
          id: `bench2_q_${n}`,
          text: `Find the value of $x$ satisfying ${(n % 5) + 2}x + ${(n % 7) + 1} = ${(n % 9) + 15}$ in the real number system.`,
          topic: topics[i % topics.length],
          options: [`$${n}$`, `$${n + 1}$`, `$${n + 2}$`, `$${n + 3}$`],
          correctAnswer: 0,
          points: 4,
        };
      });
      return {
        id: 'omr_bench_short_60q',
        title: 'Short MCQ Density Benchmark (60 Questions)',
        topic: 'Arithmetic & Algebra',
        difficulty: 'Easy',
        timeLimitMinutes: 60,
        time: 60,
        totalMarks: 240,
        questions,
        createdAt: '2026-11-28T00:00:00.000Z',
      } as MathTest;
    }
    if (benchmarkCase === '3') {
      const questions = Array.from({ length: 30 }, (_, i) => {
        const n = i + 1;
        if (i % 2 === 0) {
          return {
            id: `bench3_q_${n}`,
            text: `Compute the inverse or adjoint of $M_${n} = \\begin{pmatrix} 1 & 0 & ${n % 3} \\\\ 0 & 2 & 1 \\\\ 1 & 1 & 3 \\end{pmatrix}$ and select the matching matrix.`,
            topic: 'Matrices and Determinants',
            options: [
              '$\\begin{pmatrix} 5 & 1 & -2 \\\\ 1 & 3 & -1 \\\\ -2 & -1 & 2 \\end{pmatrix}$',
              '$\\begin{pmatrix} 1 & 0 & 0 \\\\ 0 & 1 & 0 \\\\ 0 & 0 & 1 \\end{pmatrix}$',
              '$\\begin{pmatrix} 2 & 1 & 0 \\\\ 0 & 2 & 1 \\\\ 1 & 0 & 2 \\end{pmatrix}$',
              'Singular matrix (does not exist)',
            ],
            correctAnswer: 0,
            points: 4,
          };
        }
        return {
          id: `bench3_q_${n}`,
          text: `Which of the following statements is always true for every differentiable function $f: \\mathbb{R} \\to \\mathbb{R}$ satisfying $f'(x) > 0$ on $(a, b)$?`,
          topic: 'Calculus',
          options: [
            '$f(x)$ is strictly increasing on the entire open interval $(a, b)$',
            '$f(x)$ must attain a local maximum inside $(a, b)$',
            '$f^{\\prime\\prime}(x) \\ge 0$ for all $x \\in (a, b)$',
            'None of the above statements hold in general',
          ],
          correctAnswer: 0,
          points: 4,
        };
      });
      return {
        id: 'omr_bench_matrix_30q',
        title: 'Matrix & Stacked Options Benchmark (30 Questions)',
        topic: 'Matrices & Calculus',
        difficulty: 'Hard',
        timeLimitMinutes: 45,
        time: 45,
        totalMarks: 120,
        questions,
        createdAt: '2026-11-28T00:00:00.000Z',
      } as MathTest;
    }
    const questions = Array.from({ length: 160 }, (_, i) => {
      const n = i + 1;
      const variant = i % 4;
      if (variant === 0) {
        return {
          id: `bench_q_${n}`,
          text: `Evaluate the definite integral $I_${n} = \\int_0^{\\pi/2} \\frac{\\sin^{${(n % 3) + 1}}(x)}{\\sin^{${(n % 3) + 1}}(x) + \\cos^{${(n % 3) + 1}}(x)}\\,dx$ and choose the exact value.`,
          topic: topics[i % topics.length],
          options: ['$\\frac{\\pi}{4}$', '$\\frac{\\pi}{2}$', '$\\frac{\\pi}{6}$', '$1$'],
          correctAnswer: 0,
          points: 4,
        };
      }
      if (variant === 1) {
        return {
          id: `bench_q_${n}`,
          text: `If the quadratic equation $x^2 - ${(n % 7) + 3}x + ${(n % 5) + 2} = 0$ has roots $\\alpha$ and $\\beta$, find the value of $\\alpha^2 + \\beta^2 - \\alpha\\beta$.`,
          topic: topics[i % topics.length],
          options: [`$${((n % 7) + 3) ** 2 - 3 * ((n % 5) + 2)}$`, `$${((n % 7) + 3) ** 2 - 2 * ((n % 5) + 2)}$`, `$${((n % 7) + 3) ** 2}$`, '$0$'],
          correctAnswer: 0,
          points: 4,
        };
      }
      if (variant === 2) {
        return {
          id: `bench_q_${n}`,
          text: `Find the domain of the real-valued function $f(x) = \\sqrt{x^2 - ${(n % 4) + 5}x + 6} + \\frac{1}{\\ln(x - 1)}$ satisfying all boundary constraints.`,
          topic: topics[i % topics.length],
          options: [
            '$(1, 2] \\cup [3, \\infty) \\setminus \\{2\\}$',
            '$[2, 3] \\cup (4, \\infty)$',
            '$(-\\infty, 1) \\cup (3, \\infty)$',
            '$(1, \\infty) \\setminus \\{2\\}$',
          ],
          correctAnswer: 0,
          points: 4,
        };
      }
      return {
        id: `bench_q_${n}`,
        text: `Let $A = \\begin{pmatrix} 1 & ${n % 3} \\\\ 0 & 2 \\end{pmatrix}$ be a $2 \\times 2$ matrix. Which statement holds true for $\\det(A^2 - 3A + 2I)$?`,
        topic: topics[i % topics.length],
        options: ['Equals $0$', 'Equals $4$', 'Equals $-2$', 'Undefined'],
        correctAnswer: 0,
        points: 4,
      };
    });
    return {
      id: 'omr_cross_device_benchmark_160q',
      title: 'Cross-Device A4 Print Parity Benchmark (160 Questions)',
      topic: 'Mixed Mathematics (Algebra, Calculus, Matrices)',
      difficulty: 'Medium',
      timeLimitMinutes: 160,
      time: 160,
      totalMarks: 640,
      questions,
      createdAt: '2026-11-28T00:00:00.000Z',
    } as MathTest;
  }, [isLocalBenchmark, benchmarkCase]);

  const activeAppInstituteId = selectedInstituteId || PRIMARY_WORKSPACE_ID;
  const activeAppWorkspace = getWorkspaceById(activeAppInstituteId);

  // Complete per-institute isolation for student data in App View (memoized above early returns to keep hook order invariant)
  const scopedAppTests = useMemo(
    () => tests.filter((t) => belongsToInstitute(t, activeAppInstituteId)),
    [tests, activeAppInstituteId]
  );
  const scopedAppAttempts = useMemo(
    () => attempts.filter((a) => belongsToInstitute(a, activeAppInstituteId)),
    [attempts, activeAppInstituteId]
  );
  const scopedAppSessionsMap = useMemo(
    () => Object.fromEntries(
      Object.entries(activeSessionsMap).filter(([, sess]) => belongsToInstitute(sess, activeAppInstituteId))
    ),
    [activeSessionsMap, activeAppInstituteId]
  );
  const publishedAppTests = useMemo(
    () => mergePublishedMasterTests(
      tests,
      isMasterUser(currentUser || cachedUser),
      isGuestUser(currentUser || cachedUser),
      currentUser || cachedUser
    ).filter((t) => belongsToInstitute(t, activeAppInstituteId)),
    [tests, currentUser, cachedUser, activeAppInstituteId]
  );

  if (isLocalBenchmark && omrBenchmarkTest) {
    return (
      <Suspense fallback={<StudioPageLoader label="Opening OMR Studio…" />}>
        <OmrExamStudio
          test={omrBenchmarkTest}
          currentUser={null}
          isDarkMode={false}
          initialTab="print"
          onFinishTest={() => {}}
          onExit={() => {
            window.location.href = '/';
          }}
        />
      </Suspense>
    );
  }

  if (appStoreRoute.active) {
    return (
      <InstituteAppStorePage
        selectedSlug={appStoreRoute.slug}
        onNavigateHome={navigateBackFromAppStore}
        onSelectInstituteSlug={(slug) => navigateToAppStore(slug)}
      />
    );
  }

  // If the web environment is blocked (public web browser without verification),
  // halt rendering the main app completely. Do NOT mount LmsProvider, Navbar, Batches, Tests, or Players in the background.
  if (platformAccess.isBlocked) {
    return (
      <NativeAppOnlyGuard
        iosNeedsInstall={platformAccess.iosNeedsInstall}
        onUnlocked={() => setPlatformAccess(checkPlatformAccess(true))}
        onOpenAppStore={(slug) => navigateToAppStore(slug ?? null)}
      />
    );
  }

  // Multi-Institute First-Screen Gate:
  // - Native Android APK: Choose Your Institute -> Sign In or Continue as Guest
  // - iOS Standalone PWA: Master Console Admins OR Admin-approved iOS Students (signed in via Google)
  // - Web Browser: Strictly Master Console / Institute Admin only. Guest Mode is NEVER allowed on Web.
  const activeWebUser =
    currentUser && !isGuestUser(currentUser)
      ? currentUser
      : cachedUser && !isGuestUser(cachedUser)
        ? cachedUser
        : null;
  const isUserSignedIn = Boolean(activeWebUser);
  const isNativeAppEnv = isNativeAndroid() || APP_BRAND.isLockedApk;
  const isLocalhostWeb = !isNativeAppEnv && isLocalhostBrowser();
  const isAuthorizedWebAdmin = isUserSignedIn && isMasterUser(activeWebUser, selectedInstituteId);
  void workspaceCatalogRevision;
  const isAuthorizedIosPwaStudent =
    platformAccess.isIosStandalone &&
    isUserSignedIn &&
    isEmailAllowedForIosPwa(getWorkspaceById(selectedInstituteId), activeWebUser?.email);

  const effectiveNativeInstituteId = (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa)
    ? APP_BRAND.instituteId
    : (selectedInstituteId || (isNativeAndroid() ? PRIMARY_WORKSPACE_ID : null));

  const isGateBlocked = isNativeAppEnv
    ? !effectiveNativeInstituteId || (!isUserSignedIn && !isInstituteGuestMode)
    : !selectedInstituteId || (!isAuthorizedWebAdmin && !isAuthorizedIosPwaStudent && !(isLocalhostWeb && isInstituteGuestMode));

  if (isGateBlocked) {
    return (
      <InstitutePortalGate
        selectedInstituteId={selectedInstituteId}
        onInstituteSelected={(wsId) => setSelectedInstituteId(wsId)}
        onContinueAsGuest={() => setIsInstituteGuestMode(true)}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        signedInEmail={activeWebUser?.email || null}
        isAdminAuthorized={isAuthorizedWebAdmin || isAuthorizedIosPwaStudent}
        isIosStandalone={platformAccess.isIosStandalone}
        onOpenAppStore={(slug) => navigateToAppStore(slug ?? null)}
      />
    );
  }

  // Strict Single-Device Security Gate: halt rendering the home page & LmsProvider until verified
  if (deviceLockStatus && !deviceLockStatus.allowed) {
    return (
      <div className="fixed inset-0 z-[999999] overflow-hidden bg-slate-100 dark:bg-[#0b0c10] flex items-center justify-center p-4">
        <DeviceLockedModal
          status={deviceLockStatus}
          currentUser={currentUser}
          onSignOut={handleSignOut}
          onRetryCheck={async () => {
            if (!currentUser) return false;
            const status = await enforceDeviceLock(currentUser, { isFreshLogin: true });
            if (status.allowed) {
              setDeviceLockStatus(null);
              setDeviceLockCheckedUid(currentUser.uid);
              showToast('Device reset approved! Welcome back.', 'success');
              return true;
            }
            setDeviceLockStatus(status);
            return false;
          }}
        />
      </div>
    );
  }

  // Device security verification runs silently in the background via useEffect above;
  // do not unmount/block the Home screen with a "Verifying device security..." spinner.
  return (
    <MotionConfig reducedMotion="user">
    <LmsProvider>
      <Suspense fallback={<StudioPageLoader />}>
      <div className={`min-h-screen w-full ${
        (activeTab === 'live-classes' || activeTab === 'notifications' || isInsideBatch) && !isFullVideoPlayerActive
          ? 'bg-white dark:bg-[#0b0c10]'
          : 'bg-white dark:bg-[#0b0c10]'
      } text-[#1f1f1f] dark:text-[#e3e3e3] flex flex-col font-sans antialiased selection:bg-[#0b57d0]/20 selection:text-[#0b57d0] dark:selection:text-[#a8c7fa] transition-colors duration-200`}>
      {/* Brand Welcome Screen on App Opening */}
      {!isAppLoaded && (
        <WelcomeSplash onFinish={handleWelcomeFinish} />
      )}
      {/* Real-time In-App Notification Pop-up Manager for Web App */}
      <NotificationWatcherHost
        isAppLoaded={isAppLoaded}
        onNavigateTab={(tab) => setActiveTab(tab)}
        onOpenBatchLecture={(batchId, chapterId, lectureId) => {
          setSelectedBatchId(batchId);
          setSelectedChapterId(chapterId || null);
          setSelectedLectureId(lectureId);
          setActiveTab('batches');
        }}
        onOpenBatch={(batchId) => {
          setSelectedBatchId(batchId);
          setActiveTab('batches');
        }}
        onOpenTest={(testId) => {
          const found = tests.find((t) => t.id === testId);
          if (found) {
            handleStartTest(found, 'timed');
          } else {
            showToast('Original test was deleted or unavailable.', 'error');
          }
        }}
        onShowToast={showToast}
        availableTests={scopedAppTests}
      />
      {/* Toast Notification */}
      {notification && (
        <div 
          id="app-toast-notification"
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl shadow-xl border flex items-center gap-3 text-xs sm:text-sm font-medium animate-in slide-in-from-bottom-5 duration-200 ${
            notification.type === 'error'
              ? 'bg-rose-900 text-rose-50 border-rose-700'
              : notification.type === 'warning'
              ? 'bg-amber-900 text-amber-50 border-amber-700'
              : notification.type === 'info'
              ? 'bg-slate-900 text-slate-50 border-slate-700'
              : 'bg-emerald-900 text-emerald-50 border-emerald-700'
          }`}
        >
          <span>{notification.message}</span>
          <button 
            onClick={() => setNotification(null)}
            className="text-white/70 hover:text-white text-base leading-none font-bold"
          >
            ×
          </button>
        </div>
      )}

      {/* Navigation Header:
          - Active Test Runners (take-test, omr-test) & Full-Screen Theta AI run in full-screen distraction-free chrome.
          - Desktop Viewing Experience (md:): Header is visible across all standard pages.
          - Mobile & Tablet Apps (< md): Top Header is displayed on primary tabs: Home, Batches, Tests, and Analytics.
          - When inside a batch (viewing folders, contents, or video), or inside full-screen Chapter/Subtopics view, top header is hidden on mobile & tablet to maximize workspace focus. */}
      {activeTab !== 'take-test' &&
       activeTab !== 'omr-test' &&
       activeTab !== 'create' &&
       activeTab !== 'custom-builder' &&
       activeTab !== 'master-console' &&
       activeTab !== 'settings' &&
       activeTab !== 'broadcast-post' &&
       activeTab !== 'chatbot' &&
       activeTab !== 'bulk-print' &&
       activeTab !== 'notes-repository' &&
       activeTab !== 'html-notes' &&
       activeTab !== 'live-classes' &&
       (!isFullVideoPlayerActive || !isNativeAndroid()) &&
       !isReportAnalysisActive &&
       !isChapterFullScreenActive && (
        <div
          id="app-navbar-wrapper"
          className={`sticky top-0 z-50 transition-all duration-200 shrink-0 ${
            ((activeTab === 'notifications' || activeTab === 'live-classes' || (activeTab === 'batches' && isInsideBatch)) && !isFullVideoPlayerActive)
              ? 'bg-white dark:bg-[#0b0c10]'
              : 'bg-white dark:bg-[#0b0c10]'
          } ${
            isLiveRoomActive
              ? (isNativeAndroid() ? 'hidden' : 'hidden md:sticky md:top-0 md:z-50 md:block')
              : isFullVideoPlayerActive
              ? (isNativeAndroid() ? 'hidden' : 'hidden md:fixed md:top-0 md:inset-x-0 md:z-50 md:block video-player-desktop-header')
              : activeTab === 'results' || (activeTab === 'batches' && isInsideBatch)
              ? (isNativeAndroid() ? 'hidden' : 'hidden md:block')
              : ['home', 'batches', 'tests', 'analytics'].includes(activeTab)
              ? 'block'
              : (isNativeAndroid() ? 'hidden' : 'hidden md:block')
          }`}
        >
          <Navbar
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            currentUser={currentUser}
            cachedUser={cachedUser}
            isAuthLoading={isAuthLoading}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            isDarkMode={isDarkMode}
            onToggleTheme={toggleTheme}
            onCreateNewTest={handleCreateNew}
            onDrawerOpenChange={setIsNavDrawerOpen}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenSettings={() => setActiveTab('settings')}
            isInsideBatch={isInsideBatch}
            isVideoPlaying={isFullVideoPlayerActive}
            onOpenNotifications={() => {
              if (isDesktop) {
                setIsDesktopNotificationsOpen((prev) => !prev);
              } else {
                setActiveTab('notifications');
              }
            }}
            isDesktopNotificationsOpen={isDesktopNotificationsOpen}
            onOpenCreatePost={() => setActiveTab('broadcast-post')}
            activeInstituteName={activeAppWorkspace?.name || null}
            onSwitchInstitute={() => {
              setAppInstituteGuestMode(false);
              setIsInstituteGuestMode(false);
              if (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa) {
                setSelectedAppInstituteId(APP_BRAND.instituteId);
                setSelectedInstituteId(APP_BRAND.instituteId);
              } else if (isNativeAndroid()) {
                setSelectedAppInstituteId(PRIMARY_WORKSPACE_ID);
                setSelectedInstituteId(PRIMARY_WORKSPACE_ID);
              } else {
                setSelectedAppInstituteId(null);
                setSelectedInstituteId(null);
              }
            }}
          />
        </div>
      )}

      {/* Main App Bar / Navigation Header */}

      {/* Full-Screen Focused Views - Rendered outside transformed container so position: fixed elements anchor to screen viewport */}
      {activeTab === 'take-test' && currentTest && (
        <TestRunner
          test={currentTest}
          mode={testMode}
          initialSession={resumedSession}
          currentUser={currentUser}
          isDarkMode={isDarkMode}
          onToggleTheme={toggleTheme}
          uiScale={uiScale}
          onScaleChange={setUiScale}
          onFinishTest={handleFinishTest}
          onExitTest={handleExitTest}
        />
      )}

      {activeTab === 'omr-test' && currentTest && (
        <OmrExamStudio
          key={omrSessionKey}
          test={currentTest}
          currentUser={currentUser}
          isDarkMode={isDarkMode}
          initialAttempt={omrInitialTab === 'scan' && lastAttempt?.testId === currentTest.id ? lastAttempt : null}
          initialTab={omrInitialTab}
          onFinishTest={handleFinishTest}
          onExit={() => {
            if (testOriginContext) {
              if (testOriginContext.batchId !== undefined) setSelectedBatchId(testOriginContext.batchId);
              if (testOriginContext.chapterId !== undefined) setSelectedChapterId(testOriginContext.chapterId);
              if (testOriginContext.lectureId !== undefined) setSelectedLectureId(testOriginContext.lectureId);
              if (testOriginContext.folderTab) setSelectedFolderTab(testOriginContext.folderTab);
              setActiveTab(testOriginContext.tab);
            } else {
              goBack();
            }
          }}
        />
      )}

      {activeTab === 'results' && lastAttempt && (
        <TestResultView
          test={(currentTest && currentTest.questions && currentTest.questions.length > 0 && doesAttemptBelongToTestPaper(lastAttempt, currentTest))
            ? currentTest
            : ((lastAttempt as any)?.test && (lastAttempt as any).test.questions?.length > 0)
            ? (lastAttempt as any).test
            : (tests.find((t) => doesAttemptBelongToTestPaper(lastAttempt, t)) ||
              tests.find((t) => t.id === lastAttempt.testId) ||
              currentTest || {
                id: lastAttempt.testId,
                title: lastAttempt.testTitle,
                topic: lastAttempt.testTopic,
                description: '',
                difficulty: 'Medium',
                timeLimitMinutes: 0,
                passingScorePercentage: 60,
                questions: []
              })}
          attempt={lastAttempt}
          currentUser={currentUser}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          isDarkMode={isDarkMode}
          onToggleTheme={toggleTheme}
          onRetakeTest={() => {
            const t = currentTest || tests.find((t) => t.id === lastAttempt.testId);
            if (t) handleStartTest(t, 'timed');
          }}
          onBackToDashboard={() => {
            const origin = testOriginContextRef.current || testOriginContext;
            setCurrentTest(null);
            setLastAttempt(null);
            if (origin) {
              if (origin.batchId !== undefined) setSelectedBatchId(origin.batchId);
              if (origin.chapterId !== undefined) setSelectedChapterId(origin.chapterId);
              if (origin.lectureId !== undefined) setSelectedLectureId(origin.lectureId);
              if (origin.folderTab) setSelectedFolderTab(origin.folderTab);
              setActiveTab(origin.tab);
            } else {
              setActiveTab(returnTabAfterResults || 'home');
            }
          }}
          onCreateNew={() => {
            setEditingTest(null);
            setActiveTab('create');
          }}
        />
      )}

      {activeTab === 'create' && (
        <TestEditor
          key={editingTest?.id || 'new-test'}
          initialTest={editingTest}
          initialOpenAiPrompt={editorAiPromptOpen}
          allTests={(() => {
            const isMaster = isMasterUser(currentUser || cachedUser);
            if (!isMaster) return tests;
            const activeWsId = getActiveWorkspaceForUser(currentUser?.email || cachedUser?.email)?.id || PRIMARY_WORKSPACE_ID;
            return tests.filter(
              (t) => (t.workspaceId || PRIMARY_WORKSPACE_ID) === activeWsId || isUserPersonalTest(t)
            );
          })()}
          currentUser={currentUser}
          onSaveTest={handleSaveTest}
          onDeleteTest={(testId) => {
            handleDeleteTest(testId);
            if (editingTest?.id === testId) {
              setEditingTest(null);
            }
          }}
          onCancel={() => {
            setEditingTest(null);
            setEditorAiPromptOpen(false);
            goBack();
          }}
          onExportJson={handleExportJson}
          onImportTests={handleImportTests}
          onOpenCustomPanel={() => setActiveTab('custom-builder')}
          onUnloadTest={() => {
            setEditingTest(null);
            setEditorAiPromptOpen(false);
          }}
          onStartTest={(testToRun, mode = 'timed') => {
            handleStartTest(testToRun, mode);
          }}
        />
      )}

      {activeTab === 'custom-builder' && (
        <div className="fixed inset-0 w-full h-full min-h-0 bg-white dark:bg-[#0b0c10] overflow-hidden flex flex-col z-40 font-sans">
          <CustomTestBuilder
            tests={tests}
            attempts={attempts}
            currentUser={currentUser}
            onStartCustomTest={(customTest, mode) => {
              handleSaveTest(customTest);
              handleStartTest(customTest, mode);
            }}
            onStartOmrCustomTest={(customTest) => {
              handleSaveTest(customTest);
              handleStartOmrTest(customTest);
            }}
            onSaveCustomTest={(customTest) => {
              handleSaveTest(customTest);
            }}
            onCancel={() => goBack()}
          />
        </div>
      )}

      {/* Main Content Area */}
      {activeTab !== 'take-test' && activeTab !== 'omr-test' && activeTab !== 'results' && activeTab !== 'create' && activeTab !== 'custom-builder' && activeTab !== 'master-console' && activeTab !== 'settings' && activeTab !== 'broadcast-post' && (
        <main className={`flex-1 min-w-0 ${
          (isInsideBatch || activeTab === 'notifications' || activeTab === 'live-classes') && !isFullVideoPlayerActive
            ? 'bg-white dark:bg-[#0b0c10]'
            : 'bg-white dark:bg-[#0b0c10]'
        } ${
          isInsideBatch ? 'pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.35rem)] md:pt-3 px-3 sm:px-6' : ''
        } ${
          isLiveRoomActive
            ? 'pb-0 overflow-hidden'
            : activeTab === 'live-classes'
            ? (persistentPlayback?.isMinimized ? 'pb-32 sm:pb-28 md:pb-16' : 'pb-0')
            : ['home', 'batches', 'tests', 'analytics'].includes(activeTab) && !isInsideBatch && !isChapterFullScreenActive
            ? (persistentPlayback?.isMinimized ? 'pb-40 sm:pb-36 md:pb-24' : 'pb-28 sm:pb-28 md:pb-16')
            : (persistentPlayback?.isMinimized ? 'pb-32 sm:pb-28 md:pb-16' : 'pb-12 sm:pb-12 md:pb-8')
        }`}>

          {/* MOBILE BOTTOM NAVIGATION HEADER (Home, Courses, Tests, Analytics) - Completely plain and seamless with page body and navigation area */}
          {isAppLoaded && !isFullVideoPlayerActive && !isChapterFullScreenActive && !isReportAnalysisActive && ['home', 'batches', 'tests', 'analytics'].includes(activeTab) && !isInsideBatch && (
            <nav
              id="mobile-bottom-nav"
              aria-label="Mobile Bottom Navigation"
              style={{ viewTransitionName: 'bottom-nav' }}
              className="fixed bottom-0 left-0 right-0 z-40 md:hidden bg-white dark:bg-[#0b0c10] border-0 border-none shadow-none outline-none ring-0 px-2 py-1.5 pb-[calc(max(0.65rem,env(safe-area-inset-bottom,0px)))]"
            >
              <div className="grid grid-cols-4 items-center justify-around max-w-md mx-auto">
                {/* 1. Home */}
                <button
                  id="mobile-nav-home"
                  type="button"
                  onClick={() => {
                    setSelectedLectureId(null);
                    setActiveTab('home');
                  }}
                  className={`flex flex-col items-center justify-center py-1 px-1 rounded-2xl transition active:scale-95 border-none outline-none cursor-pointer bg-transparent ${
                    activeTab === 'home'
                      ? 'text-[var(--md-sys-color-primary)] font-bold'
                      : 'text-[var(--md-sys-color-on-surface-variant)] font-medium hover:text-[var(--md-sys-color-on-surface)]'
                  }`}
                >
                  <div className={`px-3 py-1 rounded-full transition-colors ${activeTab === 'home' ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]' : 'bg-transparent'}`}>
                    <Home className="w-5 h-5" />
                  </div>
                  <span className="text-[10.5px] tracking-tight mt-0.5 font-semibold">Home</span>
                </button>

                {/* 2. Courses (Batches) */}
                <button
                  id="mobile-nav-batches"
                  type="button"
                  onClick={() => {
                    setSelectedBatchId(null);
                    setSelectedChapterId(null);
                    setSelectedLectureId(null);
                    setSelectedFolderTab('videos');
                    setBatchesFilter('all');
                    setActiveTab('batches');
                  }}
                  className={`flex flex-col items-center justify-center py-1 px-1 rounded-2xl transition active:scale-95 border-none outline-none cursor-pointer bg-transparent ${
                    activeTab === 'batches'
                      ? 'text-[var(--md-sys-color-primary)] font-bold'
                      : 'text-[var(--md-sys-color-on-surface-variant)] font-medium hover:text-[var(--md-sys-color-on-surface)]'
                  }`}
                >
                  <div className={`px-3 py-1 rounded-full transition-colors ${activeTab === 'batches' ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]' : 'bg-transparent'}`}>
                    <Layers className="w-5 h-5" />
                  </div>
                  <span className="text-[10.5px] tracking-tight mt-0.5 font-semibold">Courses</span>
                </button>

                {/* 3. Tests */}
                <button
                  id="mobile-nav-test-library"
                  type="button"
                  onClick={() => {
                    setActiveTab('tests');
                  }}
                  className={`flex flex-col items-center justify-center py-1 px-1 rounded-2xl transition active:scale-95 border-none outline-none cursor-pointer bg-transparent ${
                    activeTab === 'tests'
                      ? 'text-[var(--md-sys-color-primary)] font-bold'
                      : 'text-[var(--md-sys-color-on-surface-variant)] font-medium hover:text-[var(--md-sys-color-on-surface)]'
                  }`}
                >
                  <div className={`px-3 py-1 rounded-full transition-colors ${activeTab === 'tests' ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]' : 'bg-transparent'}`}>
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <span className="text-[10.5px] tracking-tight mt-0.5 font-semibold">Tests</span>
                </button>

                {/* 4. Analytics */}
                <button
                  id="mobile-nav-analytics"
                  type="button"
                  onClick={() => {
                    setActiveTab('analytics');
                  }}
                  className={`flex flex-col items-center justify-center py-1 px-1 rounded-2xl transition active:scale-95 border-none outline-none cursor-pointer bg-transparent ${
                    activeTab === 'analytics'
                      ? 'text-[var(--md-sys-color-primary)] font-bold'
                      : 'text-[var(--md-sys-color-on-surface-variant)] font-medium hover:text-[var(--md-sys-color-on-surface)]'
                  }`}
                >
                  <div className={`px-3 py-1 rounded-full transition-colors ${activeTab === 'analytics' ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]' : 'bg-transparent'}`}>
                    <BarChart3 className="w-5 h-5" />
                  </div>
                  <span className="text-[10.5px] tracking-tight mt-0.5 font-semibold">Analytics</span>
                </button>
              </div>
            </nav>
          )}

          {/* Primary Home Tabs (Home, Courses/Batches, Tests, Analytics) with Shared Pull-to-Refresh */}
          <PullToRefreshWrapper
            enabled={
              ['home', 'batches', 'tests', 'analytics'].includes(activeTab) &&
              !isInsideBatch &&
              !isLiveRoomActive &&
              !isFullVideoPlayerActive &&
              !isReportAnalysisActive
            }
            onRefresh={async () => {
              await Promise.allSettled([
                refreshCloudTests(testsLimit, true),
                refreshAttemptsHistory(attemptsLimit, true),
              ]);
            }}
          >
          <div className="relative" style={{ viewTransitionName: 'app-page' }}>
          {/* Home Dashboard (Elevate Unified Coaching & Assessment Feed) - Cached via content-visibility for instant return */}
          {(activeTab === 'home' || visitedPrimaryTabs.home) && (
            <div
              className={activeTab === 'home' ? 'm3-tab-active' : 'spa-tab-cached-hidden'}
              aria-hidden={activeTab !== 'home'}
              {...(activeTab !== 'home' ? ({ inert: '' } as any) : {})}
            >
            <HomeLiveBannerSection>
              <div className={isLiveRoomActive || isFullVideoPlayerActive ? 'hidden' : 'contents'}>
                <HomeDashboard
              tests={publishedAppTests}
              attempts={scopedAppAttempts}
              currentUser={currentUser}
              userProfile={userProfile}
              onStartTest={(test) => handleStartTest(test, 'timed')}
              onStartOmrTest={(test) => handleStartOmrTest(test)}
              onViewAttemptResult={handleViewAttemptResult}
              onOpenBatches={(filter) => {
                setSelectedBatchId(null);
                setSelectedChapterId(null);
                setSelectedLectureId(null);
                setSelectedFolderTab('videos');
                setBatchesFilter(filter || 'all');
                setActiveTab('batches');
              }}
              onSelectBatch={(batchId) => {
                setSelectedBatchId(batchId);
                setSelectedChapterId(null);
                setSelectedLectureId(null);
                setSelectedFolderTab('videos');
                setBatchesFilter('all');
                setActiveTab('batches');
              }}
              onPlayLecture={handlePlayLecture}
              onSelectLecture={(batchId, lectureId) => {
                setSelectedBatchId(batchId);
                setSelectedLectureId(lectureId);
                setSelectedFolderTab('videos');
                setActiveTab('batches');
              }}
              onOpenAllTests={() => setActiveTab('tests')}
              onOpenAnalytics={() => setActiveTab('analytics')}
              onOpenNotes={() => setActiveTab('notes-repository')}
              onOpenThetaAI={() => setActiveTab('chatbot')}
              onOpenOmr={() => setActiveTab('bulk-print')}
              onOpenCustomBuilder={() => setActiveTab('custom-builder')}
              onOpenCreatePost={() => setActiveTab('broadcast-post')}
            />
              </div>
            </HomeLiveBannerSection>
            </div>
          )}

          {/* Video Batches & LMS Suite (Elevate Integrated Curriculum) - Cached via content-visibility */}
          {(activeTab === 'batches' || visitedPrimaryTabs.batches) && (
            <div
              className={activeTab === 'batches' ? 'm3-tab-active' : 'spa-tab-cached-hidden'}
              aria-hidden={activeTab !== 'batches'}
              {...(activeTab !== 'batches' ? ({ inert: '' } as any) : {})}
            >
            <div className={`max-w-7xl mx-auto ${isLectureViewActive ? 'px-0 lg:px-6 py-0 lg:py-6' : 'px-3 sm:px-6 pt-1.5 sm:pt-4 pb-4 sm:pb-6'}`}>
              <BatchDetailView
                batchId={selectedBatchId || undefined}
                initialLectureId={selectedLectureId}
                initialChapterId={selectedChapterId}
                initialFolderTab={selectedFolderTab}
                initialSeekSeconds={initialSeekSeconds}
                isMasterEditMode={isMasterUser(currentUser || cachedUser)}
                onBatchChange={(batchId) => {
                  setSelectedBatchId(batchId);
                  if (!batchId) setBatchesStage('batch_list');
                }}
                onChapterChange={setSelectedChapterId}
                onLectureChange={setSelectedLectureId}
                onFolderTabChange={setSelectedFolderTab}
                availableTests={scopedAppTests}
                attempts={attempts}
                userProfile={userProfile}
                currentUser={currentUser}
                onViewAttemptResult={handleViewAttemptResult}
                initialFilter={batchesFilter}
                onStartTest={(test, batchContext) => {
                  if (batchContext?.batchId) setSelectedBatchId(batchContext.batchId);
                  if (batchContext?.chapterId) setSelectedChapterId(batchContext.chapterId);
                  if (batchContext?.folderTab) setSelectedFolderTab(batchContext.folderTab);
                  handleStartTest(
                    test,
                    'timed',
                    batchContext ? {
                      tab: 'batches',
                      batchId: batchContext.batchId,
                      chapterId: batchContext.chapterId,
                      folderTab: batchContext.folderTab || 'tests',
                    } : undefined
                  );
                }}
                onStartOmrTest={(test, batchContext) => {
                  if (batchContext?.batchId) setSelectedBatchId(batchContext.batchId);
                  if (batchContext?.chapterId) setSelectedChapterId(batchContext.chapterId);
                  if (batchContext?.folderTab) setSelectedFolderTab(batchContext.folderTab);
                  handleStartOmrTest(
                    test,
                    'print',
                    batchContext ? {
                      tab: 'batches',
                      batchId: batchContext.batchId,
                      chapterId: batchContext.chapterId,
                      folderTab: batchContext.folderTab || 'tests',
                    } : undefined
                  );
                }}
                onBack={() => {
                  setSelectedLectureId(null);
                  setSelectedChapterId(null);
                  setSelectedBatchId(null);
                  setSelectedFolderTab('videos');
                  setBatchesStage('batch_list');
                  goBack();
                }}
                onStageChange={(stage) => {
                  setBatchesStage(stage);
                  setIsLectureViewActive(stage === 'lecture_view');
                }}
                onPlayLecture={handlePlayLecture}
              />
            </div>
            </div>
          )}

          {/* Mock Tests Library - Cached via content-visibility */}
          {(activeTab === 'tests' || visitedPrimaryTabs.tests) && (
            <div
              className={activeTab === 'tests' ? 'm3-tab-active' : 'spa-tab-cached-hidden'}
              aria-hidden={activeTab !== 'tests'}
              {...(activeTab !== 'tests' ? ({ inert: '' } as any) : {})}
            >
            <TestList
              tests={publishedAppTests}
              attempts={scopedAppAttempts}
              currentUser={currentUser}
              userProfile={userProfile}
              activeSession={activeTestSession && belongsToInstitute(activeTestSession, activeAppInstituteId) ? activeTestSession : null}
              activeSessionsMap={scopedAppSessionsMap}
              onResumeSession={handleResumeSession}
              onStartTest={handleStartTest}
              onStartOmrTest={handleStartOmrTest}
              onEditTest={handleEditTest}
              onDeleteTest={handleDeleteTest}
              onViewAttemptResult={handleViewAttemptResult}
              onExportJson={handleExportJson}
              onCreateNew={handleCreateNew}
              onSignIn={handleSignIn}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              hasMoreTests={hasMoreTests}
              isLoadingMoreTests={isLoadingMoreTests}
              onLoadMoreTests={handleLoadMoreTests}
              onOpenBulkPrint={() => setActiveTab('bulk-print')}
              onOpenBatches={() => {
                setSelectedBatchId(null);
                setSelectedChapterId(null);
                setSelectedLectureId(null);
                setSelectedFolderTab('videos');
                setBatchesFilter('all');
                setActiveTab('batches');
              }}
            />
            </div>
          )}

      {/* Dedicated Full-Page Live Classes Management View (Plain White Formal Canvas) */}
      {activeTab === 'live-classes' && isMasterUser(currentUser || cachedUser) && (
        <div className="w-full flex-1 min-h-[100dvh] bg-white dark:bg-[#0b0c10]">
          <div className="w-full max-w-6xl mx-auto md:px-6 md:py-5">
            <LiveClassManagerPanel
              onBack={() => goBack()}
              onOpenLiveRoom={() => setActiveTab('home')}
            />
          </div>
        </div>
      )}

      {/* Performance Analytics - Cached via content-visibility for instant return */}
      {(activeTab === 'analytics' || visitedPrimaryTabs.analytics) && (
        <div
          className={activeTab === 'analytics' ? 'm3-tab-active' : 'spa-tab-cached-hidden'}
          aria-hidden={activeTab !== 'analytics'}
          {...(activeTab !== 'analytics' ? ({ inert: '' } as any) : {})}
        >
        <PerformanceAnalytics
          tests={scopedAppTests}
          attempts={scopedAppAttempts}
          currentUser={currentUser}
          userProfile={userProfile}
          onLoadMoreAttempts={handleLoadMoreAttempts}
          hasMoreAttempts={hasMoreAttempts}
          isLoadingMoreAttempts={isLoadingMoreAttempts}
          onViewAttemptResult={handleViewAttemptResult}
          onRetakeTest={handleRetakeTestFromId}
          onNavigateToTests={() => setActiveTab('tests')}
          onBack={() => goBack()}
          onOpenCustomBuilder={() => setActiveTab('custom-builder')}
          onSignIn={handleSignIn}
          onGenerateThetaCourse={(prompt) => {
            setChatbotInitialPrompt(prompt);
            setActiveTab('chatbot');
          }}
          onNavigateTab={(tab) => setActiveTab(tab as ActiveTab)}
        />
        </div>
      )}
          </div>
          </PullToRefreshWrapper>

          {/* Dedicated Gemini Multi-Turn Chatbot (Full-Screen Immersive Canvas without top header offset) */}
          {activeTab === 'chatbot' && (
            <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#131314] overflow-hidden flex flex-col z-40">
              <GeminiChatbotView 
                isDarkMode={isDarkMode} 
                tests={scopedAppTests}
                attempts={scopedAppAttempts}
                userProfile={userProfile}
                initialPrompt={chatbotInitialPrompt}
                onClearInitialPrompt={() => setChatbotInitialPrompt(null)}
                onSaveTest={handleSaveTest}
                onDeleteTest={handleDeleteTest}
                onStartTest={handleStartTest}
                onEditTest={handleEditTest}
                onNavigateTab={(tab) => setActiveTab((tab as ActiveTab) || 'home')}
                onBack={() => goBack()}
              />
            </div>
          )}

          {/* Unified Notes Studio (Formula Notes, Study Repository & HTML Notes with Google Drive Sync) */}
          {activeTab === 'notes-repository' && (
            <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#0b0c10] overflow-hidden flex flex-col z-30">
              <NotesStudio
                tests={scopedAppTests}
                currentUser={currentUser}
                initialMode="repository"
                onBack={() => goBack()}
                onStartTest={(test) => handleStartTest(test, 'timed')}
                isDarkMode={isDarkMode}
                toggleTheme={toggleTheme}
              />
            </div>
          )}

          {/* Unified Notes Studio - HTML Projects & Code Mode */}
          {activeTab === 'html-notes' && (
            <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#0b0c10] overflow-hidden flex flex-col z-30">
              <NotesStudio
                tests={scopedAppTests}
                currentUser={currentUser}
                initialMode="html"
                onBack={() => goBack()}
                onStartTest={(test) => handleStartTest(test, 'timed')}
                isDarkMode={isDarkMode}
                toggleTheme={toggleTheme}
              />
            </div>
          )}

          {/* Bulk Print & OMR Studio */}
          {activeTab === 'bulk-print' && (
            <BulkPrintStudio
              tests={tests}
              onExit={() => goBack()}
              onLaunchOmrScan={(test, tab) => handleStartOmrTest(test, tab || 'scan')}
            />
          )}

          {/* Full-Screen Material 3 Real Batch Notifications & Updates Page (Mobile / Small Screen) */}
          {activeTab === 'notifications' && !isDesktop && (
            <div className="fixed inset-0 z-40 w-full h-[100dvh] max-h-[100dvh] bg-white dark:bg-[#0b0c10] overflow-hidden flex flex-col touch-pan-y">
              <NotificationsView
                onBack={() => goBack()}
                onNavigateTab={(tab) => setActiveTab(tab)}
                onOpenLiveClass={(liveClassId, batchId) => {
                  window.dispatchEvent(
                    new CustomEvent('elevate:open-live-class', { detail: { liveClassId, batchId } })
                  );
                }}
                onOpenBatchLecture={(batchId, chapterId, lectureId) => {
                  setSelectedBatchId(batchId);
                  setSelectedChapterId(chapterId);
                  setSelectedLectureId(lectureId);
                  setSelectedFolderTab('videos');
                  setActiveTab('batches');
                }}
                onOpenBatch={(batchId) => {
                  setSelectedBatchId(batchId);
                  setSelectedChapterId(null);
                  setSelectedLectureId(null);
                  setSelectedFolderTab('videos');
                  setActiveTab('batches');
                }}
                onOpenTest={(testId) => {
                  const found = tests.find((t) => t.id === testId) || getCachedFullTest(testId);
                  if (found) {
                    setGlobalDetailTest(found);
                  } else {
                    setActiveTab('tests');
                  }
                }}
                isDarkMode={isDarkMode}
                onOpenCreatePost={() => setActiveTab('broadcast-post')}
              />
            </div>
          )}
        </main>
      )}

      {/* Desktop Right-Side Slide-Over Notifications Drawer Panel matching navigation drawer animation */}
      {isDesktop && isDesktopNotificationsOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="m3-backdrop-enter fixed inset-0 bg-black/40 z-50 flex justify-end select-none cursor-pointer"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsDesktopNotificationsOpen(false);
          }}
        >
          {/* Right Slide-Over Panel matching navigation drawer animation and physics */}
          <div
            className="m3-drawer-right-enter bg-white dark:bg-[#121316] w-full sm:w-[460px] md:w-[480px] max-w-full h-full flex flex-col shadow-2xl rounded-l-[24px] overflow-hidden touch-pan-y cursor-default drawer-panel relative z-10 text-[#1f1f1f] dark:text-[#e3e3e3] border-l border-slate-200/80 dark:border-zinc-800/80"
            role="dialog"
            aria-modal="true"
            aria-label="Notifications & Updates"
            onClick={(e) => e.stopPropagation()}
          >
                <NotificationsView
                  isDrawer={true}
                  onBack={() => setIsDesktopNotificationsOpen(false)}
                  onNavigateTab={(tab) => {
                    setActiveTab(tab);
                    setIsDesktopNotificationsOpen(false);
                  }}
                  onOpenLiveClass={(liveClassId, batchId) => {
                    setIsDesktopNotificationsOpen(false);
                    window.dispatchEvent(
                      new CustomEvent('elevate:open-live-class', { detail: { liveClassId, batchId } })
                    );
                  }}
                  onOpenBatchLecture={(batchId, chapterId, lectureId) => {
                    setSelectedBatchId(batchId);
                    setSelectedChapterId(chapterId);
                    setSelectedLectureId(lectureId);
                    setSelectedFolderTab('videos');
                    setActiveTab('batches');
                    setIsDesktopNotificationsOpen(false);
                  }}
                  onOpenBatch={(batchId) => {
                    setSelectedBatchId(batchId);
                    setSelectedChapterId(null);
                    setSelectedLectureId(null);
                    setSelectedFolderTab('videos');
                    setActiveTab('batches');
                    setIsDesktopNotificationsOpen(false);
                  }}
                  onOpenTest={(testId) => {
                    const found = tests.find((t) => t.id === testId) || getCachedFullTest(testId);
                    if (found) {
                      setGlobalDetailTest(found);
                    } else {
                      setActiveTab('tests');
                    }
                    setIsDesktopNotificationsOpen(false);
                  }}
                  isDarkMode={isDarkMode}
                  onOpenCreatePost={() => {
                    setIsDesktopNotificationsOpen(false);
                    setActiveTab('broadcast-post');
                  }}
                />
          </div>
        </div>,
        document.body
      )}

      {/* Resume Confirmation Modal */}
      {showResumeModal && activeTestSession && (
        <ResumeTestModal
          isOpen={showResumeModal}
          activeSession={activeTestSession}
          pendingTestTitle={pendingStartTest?.test?.title}
          onResume={handleResumeSession}
          onStartNew={handleStartNewTest}
          onClose={() => {
            setShowResumeModal(false);
            setPendingStartTest(null);
          }}
        />
      )}

      {/* Global Test Detail & Attempt Records Modal (for Notifications & Direct Deep Links) */}
      {globalDetailTest && (
        <TestDetailModal
          test={globalDetailTest}
          onClose={() => setGlobalDetailTest(null)}
          attempts={attempts}
          userProfile={userProfile}
          currentUser={currentUser}
          allTests={tests}
          onStartTest={(testToStart) => handleStartTest(testToStart, 'timed')}
          onStartOmrTest={(testToStart) => handleStartOmrTest(testToStart)}
          onViewAttemptResult={handleViewAttemptResult}
        />
      )}

      {/* Full-Screen Academic Master Console (Exclusively for sanju3456k@gmail.com) */}
      {activeTab === 'master-console' && isMasterUser(currentUser || cachedUser) && (
        <MasterConsoleView
          onBack={() => goBack()}
          tests={tests}
          attempts={attempts}
          currentUserEmail={currentUser?.email || cachedUser?.email}
          currentUserId={currentUser?.uid || cachedUser?.uid}
          currentUserName={currentUser?.displayName || cachedUser?.displayName}
          isDarkMode={isDarkMode}
          onToggleTheme={toggleTheme}
          onStartTest={handleStartTest}
          onEditTest={handleEditTest}
          onRefreshTests={() => {
            const targetUid = currentUser?.uid || cachedUser?.uid || null;
            const freshTests = loadScopedTests(targetUid);
            const isMaster = isMasterUser(currentUser || cachedUser);
            const isGuest = isGuestUser(currentUser || cachedUser);
            const merged = mergePublishedMasterTests(freshTests, isMaster, isGuest, currentUser || cachedUser);
            if (Array.isArray(merged) && merged.length > 0) {
              setTests(merged);
            }
          }}
          onSignIn={handleSignIn}
          onOpenBatch={(bId) => {
            setSelectedBatchId(bId);
            setSelectedChapterId(null);
            setSelectedLectureId(null);
            setBatchesStage('folder_content');
            setActiveTab('batches');
          }}
        />
      )}

      {/* Atomic Guest-to-Account Migration Modal */}
      <GuestMigrationModal
        isOpen={isGuestMigrationOpen}
        onClose={() => setIsGuestMigrationOpen(false)}
        currentUser={currentUser}
        summary={guestMigrationSummary}
        onMigrationComplete={(res) => {
          showToast(
            `Transferred ${res.migratedAttempts} attempts and ${res.migratedTests} custom tests to your account!`,
            'success'
          );
          const activeUid = currentUser?.uid || null;
          const freshTests = loadScopedTests(activeUid);
          const isMaster = isMasterUser(currentUser || cachedUser);
          const isGuest = isGuestUser(currentUser || cachedUser);
          setTests(mergePublishedMasterTests(freshTests, isMaster, isGuest));
          const freshAttempts = loadScopedAttempts(activeUid);
          setAttempts(freshAttempts);
        }}
      />

      {/* Full-Page Settings & Offline Storage View (Zero-Lag On-Demand Mount) */}
      {activeTab === 'settings' && (
        <SettingsModal
          isOpen={true}
          onClose={() => goBack()}
          uiScale={uiScale}
          onScaleChange={setUiScale}
          isDarkMode={isDarkMode}
          onToggleTheme={toggleTheme}
          currentUser={currentUser}
          onDataChanged={() => {
            const activeUid = currentUser?.uid || null;
            const freshTests = loadScopedTests(activeUid);
            const isMaster = isMasterUser(currentUser || cachedUser);
            const isGuest = isGuestUser(currentUser || cachedUser);
            setTests(mergePublishedMasterTests(freshTests, isMaster, isGuest));
            const freshAttempts = loadScopedAttempts(activeUid);
            setAttempts(freshAttempts);
            const freshSessions = loadAllScopedActiveSessions(activeUid);
            setActiveSessionsMap(freshSessions);
            setActiveTestSession(loadScopedActiveSession(activeUid));
            lastSavedTestsRef.current = freshTests;
            lastSavedAttemptsRef.current = freshAttempts;
          }}
        />
      )}

      {/* PWA Install Modal with Authentic Elevate Home Screen App Icon */}
      <InstallAppModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
        deferredPrompt={deferredPrompt}
        isIOS={isIOS}
        isIframe={isIframe}
        onTriggerInstall={triggerInstallPrompt}
      />

      {/* SHARED TEST IMPORT CONFIRMATION MODAL */}
      {pendingImportedTest && (
        <div
          className="m3-backdrop-enter fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        >
          <div
            className="m3-modal-enter bg-[#f8fafc] dark:bg-[#1a1c23] w-full max-w-md rounded-3xl shadow-2xl border border-slate-200/80 dark:border-[#272932] p-5 sm:p-6 space-y-4 text-slate-900 dark:text-zinc-100 text-left"
          >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200/80 dark:border-[#272932]">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-full bg-[#d3e3fd] dark:bg-[#004a77] text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center font-bold shrink-0">
                    <Share2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">Add Shared Test?</h3>
                    <p className="text-xs text-slate-500 dark:text-zinc-400">Someone shared a practice test with you</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPendingImportedTest(null);
                    if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
                      window.history.replaceState({}, '', window.location.pathname);
                    }
                  }}
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-[#272932] text-slate-500 dark:text-zinc-400 flex items-center justify-center cursor-pointer hover:bg-slate-200 dark:hover:bg-[#343744] transition-colors border-0 outline-none"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-white dark:bg-[#0b0c10] border border-slate-200/80 dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#d3e3fd] dark:bg-[#004a77] text-[#041e49] dark:text-[#c2e7ff]">
                    {pendingImportedTest.topic}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 font-semibold">
                    {pendingImportedTest.questions?.length || 0} Questions
                  </span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-zinc-100 leading-snug">
                  {pendingImportedTest.title}
                </h4>
                {pendingImportedTest.description && (
                  <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2">
                    {pendingImportedTest.description}
                  </p>
                )}
              </div>

              <p className="text-xs text-slate-600 dark:text-zinc-400 text-center font-medium">
                Would you like to save this test to your Test Library?
              </p>

              <div className="flex flex-col sm:flex-row items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleConfirmAddImportedTest(pendingImportedTest, false)}
                  className="w-full sm:flex-1 py-2.5 text-xs font-bold text-slate-800 dark:text-zinc-200 bg-slate-100 dark:bg-[#272932] hover:bg-slate-200 dark:hover:bg-[#343744] rounded-full cursor-pointer transition-colors shadow-2xs border-0 outline-none"
                >
                  Save Test
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmAddImportedTest(pendingImportedTest, true)}
                  className="w-full sm:flex-1 py-2.5 text-xs font-bold text-white bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] dark:text-[#041e49] rounded-full shadow-md cursor-pointer transition-all flex items-center justify-center gap-1.5 border-0 outline-none"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Save Test & Attempt</span>
                </button>
              </div>
          </div>
        </div>
      )}
      {/* Full-Page Master Broadcast Post Composer View (Zero-Lag On-Demand Mount) */}
      {activeTab === 'broadcast-post' && isMasterUser(currentUser || cachedUser) && (
        <CreatePostModal
          isOpen={true}
          onClose={() => goBack()}
          currentUser={currentUser || cachedUser}
        />
      )}

      {/* Persistent Single-Instance YouTube-Style Video Player (Never unmounts across Mini/Expanded transitions) */}
      <GlobalPersistentPlayer
        playback={persistentPlayback}
        onUpdatePlayback={setPersistentPlayback}
        onClose={() => setPersistentPlayback(null)}
        activeTab={activeTab}
        user={currentUser || cachedUser || { id: 'guest', name: 'Student', role: 'student' }}
        isInsideBatch={isInsideBatch}
      />

      {/* Persistent Single-Instance Live Class Player (Supports In-App MiniPlayer & Android OS PiP) */}
      <PersistentLiveClassHost
        activeTab={activeTab}
        isInsideBatch={isInsideBatch}
        onCloseBatchPlayback={handleCloseBatchPlayback}
        onLiveRoomActiveChange={setIsLiveRoomActive}
      />
    </div>
      </Suspense>
    </LmsProvider>
    </MotionConfig>
  );
}
