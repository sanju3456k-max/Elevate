import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { APP_BRAND } from '../config/appBrand';
import { motion, AnimatePresence } from 'motion/react';
import { setAppThemeColor } from '../lib/appThemeColor';
import { secureStorage } from '../lib/secureStorage';
import { McbUxAuditPanel } from './McbUxAuditPanel';
import { MasterTeamAccessPanel } from './admin/MasterTeamAccessPanel';
import { ElevateAiPage } from './admin/ElevateAiPage';
import { InstituteAppStorePage } from './storefront/InstituteAppStorePage';
import {
  STATIC_INSTITUTES_REGISTRY,
  type StaticInstituteEntry,
} from '../config/institutesRegistry';
import {
  type MasterWorkspace,
  PRIMARY_WORKSPACE_ID,
  getWorkspacesForUser,
  getActiveWorkspaceForUser,
  setPreferredWorkspaceId,
  fetchMasterWorkspacesFromCloud,
  migrateLegacyDataToPrimaryWorkspace,
  isRootSuperAdmin,
} from '../lib/masterWorkspace';
import {
  ArrowLeft,
  Crown,
  ShieldCheck,
  Sparkles,
  BookOpen,
  Users,
  Send,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Clock,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Edit3,
  X,
  Target,
  FileCheck,
  Search,
  Filter,
  Check,
  BarChart2,
  BarChart3,
  Award,
  Zap,
  HelpCircle,
  Database,
  Download,
  Eye,
  Sun,
  Moon,
  ToggleLeft,
  ToggleRight,
  FileText,
  Activity,
  Info,
  Trash2,
  RotateCw,
  Package,
  Folder,
  Smartphone,
  Settings,
  UserPlus,
  ShieldAlert,
  IndianRupee,
  Globe,
  Lock,
  Printer,
  Bot,
  SlidersHorizontal,
  FileEdit,
  Share2,
  Loader2,
  Radio,
  FileSpreadsheet,
  ExternalLink,
} from 'lucide-react';
import { isFeatureEnabled } from '../config/featureSwitches';
import {
  buildTestReportSheetData,
  exportCohortReportToGoogleSheets,
  getLinkedTestSheetRecord,
  GoogleSheetsReportExportResult,
  LinkedTestSheetRecord,
} from '../lib/googleSheetsReportService';
import {
  isCloudflareApiConfigured,
  cfPushToAppsScriptBridge,
  cfSaveBatchDirectory,
} from '../lib/cloudflareApiClient';
import type { MathTest, TestAttempt, RemedialFilterType, AssignedRemedialTest } from '../types';
import { getTestDurationMinutes } from '../utils/testFormatConverter';
import { 
  MASTER_ADMIN_EMAIL, 
  publishMasterTest, 
  unpublishMasterTest,
  toggleTestPublishStatus,
  filterMasterTests, 
  previewRemedialCohort, 
  dispatchAdaptiveRemedialTests, 
  getMasterDispatchLedger,
  fetchMasterDispatchLedgerFromCloud,
  toggleRemedialAssignmentStatus,
  deleteRemedialAssignment,
  deleteAllRemedialAssignments,
  unassignAllRemedialTests,
  isMasterTest,
  isTestPublished,
  getMasterPublishedTestIds,
  fetchPublishedMasterTestsFromCloud,
  getPerTestCohortAnalytics,
  fetchCohortAttemptsForTest,
  getAllLocalAttemptsAcrossAccounts,
  publishTestToBatchCatalog,
  isDeprecatedTest,
  ALL_BATCHES_CONTEXT_ID,
  filterTestsByActiveBatch,
  filterAttemptsByActiveBatch,
  filterDispatchLedgerByActiveBatch,
  type PerTestCohortAnalytics,
  type RemedialDeleteScope
} from '../lib/masterAccount';
import { loadFullTestOnDemand } from '../lib/storage';
import { APP_STYLES } from './ui/AppStyles';
import {
  adminResetDeviceLock,
  fetchStudentDeviceDetails,
  type StudentDeviceDetails,
} from '../lib/deviceAuthService';
import { M3Switch } from './ui/Material3';
import { useApp } from '../lms/LmsContext';
import { auth, signInWithGoogle, db } from '../lib/firebase';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Student360Modal } from './Student360Modal';
import { CohortAnalyticsVisualDashboard } from './CohortAnalyticsVisualDashboard';

interface MasterConsoleViewProps {
  onBack: () => void;
  tests: MathTest[];
  attempts: TestAttempt[];
  currentUserEmail?: string | null;
  currentUserId?: string | null;
  currentUserName?: string | null;
  isDarkMode?: boolean;
  onToggleTheme?: () => void;
  onStartTest?: (test: MathTest, mode: 'timed' | 'practice') => void;
  onEditTest?: (test: MathTest) => void;
  onRefreshTests?: () => void;
  onSignIn?: () => void;
  onOpenBatch?: (batchId: string) => void;
}

export type MasterConsoleNavTab =
  | 'elevate_ai'
  | 'roster'
  | 'remedial'
  | 'analytics'
  | 'publishing'
  | 'team'
  | 'settings'
  | 'storefront'
  | 'ux_audit';

export const MasterConsoleView: React.FC<MasterConsoleViewProps> = ({
  onBack,
  tests,
  attempts,
  currentUserEmail,
  currentUserId,
  currentUserName,
  isDarkMode,
  onToggleTheme,
  onStartTest,
  onEditTest,
  onRefreshTests,
  onSignIn,
}) => {
  const [activeTab, setActiveTab] = useState<MasterConsoleNavTab>('roster');

  // Desktop Collapsible Elevator Sidebar Drawer (persisted in Encrypted Vault)
  const [isDesktopSidebarCollapsed, setIsDesktopSidebarCollapsed] = useState<boolean>(() => {
    try {
      return secureStorage.getItem('elevate_mc_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleDesktopSidebar = () => {
    setIsDesktopSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        secureStorage.setItem('elevate_mc_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  // ==========================================
  // Universal Multi-Tenant Batch Context
  // ==========================================
  const {
    batches: allBatches,
    chapters,
    lectures,
    batchTests,
    students,
    enrollments,
    globalGuestAccessMode,
    setGlobalGuestAccessMode,
    getEnrollmentsForBatch,
    loadRosterForBatch,
    enrollStudentByContact,
    revokeStudentEnrollment,
    updateBatch,
    deleteBatch,
    showSecurityToast,
    securitySettings,
    updateSecuritySettings,
    studentFeatureAccess,
    updateStudentFeatureAccess,
    getTestsForBatch,
    addTestToBatchCatalog,
    deleteBatchTest,
    toggleTestInChapter,
    loadCurriculumForBatch,
  } = useApp();

  // Workspace-Scoped Isolation (Sanju vs Institute B)
  const [workspaces, setWorkspaces] = useState<MasterWorkspace[]>(() =>
    getWorkspacesForUser(currentUserEmail)
  );
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() =>
    (APP_BRAND.isLockedApk || APP_BRAND.isLockedPwa) && APP_BRAND.instituteId
      ? APP_BRAND.instituteId
      : getActiveWorkspaceForUser(currentUserEmail)?.id || PRIMARY_WORKSPACE_ID
  );

  useEffect(() => {
    const refreshWs = () => {
      const list = getWorkspacesForUser(currentUserEmail);
      setWorkspaces(list);
      if (list.length > 0 && !list.some((w) => w.id === activeWorkspaceId)) {
        const resolved = getActiveWorkspaceForUser(currentUserEmail);
        if (resolved) setActiveWorkspaceId(resolved.id);
      }
    };
    refreshWs();
    fetchMasterWorkspacesFromCloud().then(refreshWs).catch(() => {});
    if (isRootSuperAdmin(currentUserEmail)) {
      try {
        const migratedFlag = secureStorage.getItem('elevate_sanju_ws_migrated_v1');
        if (!migratedFlag) {
          migrateLegacyDataToPrimaryWorkspace(currentUserEmail)
            .then((res) => {
              secureStorage.setItem('elevate_sanju_ws_migrated_v1', 'true');
              if (res.batchesMigrated > 0 || res.testsMigrated > 0 || res.announcementsMigrated > 0) {
                showSecurityToast(
                  `Migrated ${res.batchesMigrated} batches & ${res.testsMigrated} tests to Sanju Primary Workspace.`
                );
              }
            })
            .catch(() => {});
        }
      } catch {}
    }
    window.addEventListener('master-workspaces-updated', refreshWs);
    return () => window.removeEventListener('master-workspaces-updated', refreshWs);
  }, [currentUserEmail, activeWorkspaceId]);

  const activeWorkspace = useMemo<MasterWorkspace>(() => {
    return (
      workspaces.find((w) => w.id === activeWorkspaceId) ||
      workspaces[0] || {
        id: PRIMARY_WORKSPACE_ID,
        name: APP_BRAND.isWhiteLabel ? APP_BRAND.name : 'Elevate',
        ownerEmail: (currentUserEmail || MASTER_ADMIN_EMAIL).toLowerCase(),
        teamAdminEmails: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    );
  }, [workspaces, activeWorkspaceId, currentUserEmail]);

  const batches = useMemo(() => {
    return allBatches.filter(
      (b) => (b.workspaceId || PRIMARY_WORKSPACE_ID) === activeWorkspace.id
    );
  }, [allBatches, activeWorkspace.id]);

  const workspaceBatchIdsKey = useMemo(() => batches.map((b) => b.id).join(','), [batches]);
  const workspaceBatchDirKey = useMemo(
    () => batches.map((b) => `${b.id}=${b.title || ''}`).sort().join('|'),
    [batches]
  );

  useEffect(() => {
    if (!workspaceBatchDirKey || !isCloudflareApiConfigured()) return;
    void cfSaveBatchDirectory(
      batches.map((b) => ({ id: b.id, title: b.title, workspaceId: (b as any).workspaceId || activeWorkspaceId })),
      activeWorkspaceId
    ).catch(() => {});
  }, [workspaceBatchDirKey, activeWorkspaceId]);

  const workspaceTests = useMemo(() => {
    return tests.filter(
      (t) => (t.workspaceId || PRIMARY_WORKSPACE_ID) === activeWorkspace.id
    );
  }, [tests, activeWorkspace.id]);

  const [selectedBatchId, setSelectedBatchId] = useState<string>(() => batches[0]?.id || ALL_BATCHES_CONTEXT_ID);
  const isAllBatchesSelected = selectedBatchId === ALL_BATCHES_CONTEXT_ID;
  const concreteBatchId = isAllBatchesSelected ? (batches[0]?.id || 'batch_testing_01') : selectedBatchId;

  useEffect(() => {
    if (!isAllBatchesSelected && batches.length > 0 && !batches.some((b) => b.id === selectedBatchId)) {
      setSelectedBatchId(batches[0].id);
    }
  }, [batches, selectedBatchId, isAllBatchesSelected]);

  useEffect(() => {
    if (concreteBatchId && !isAllBatchesSelected) {
      loadRosterForBatch(concreteBatchId);
      loadCurriculumForBatch(concreteBatchId);
    } else if (isAllBatchesSelected && workspaceBatchIdsKey) {
      workspaceBatchIdsKey.split(',').filter(Boolean).forEach((id) => loadCurriculumForBatch(id));
    }
  }, [concreteBatchId, isAllBatchesSelected, workspaceBatchIdsKey, loadRosterForBatch, loadCurriculumForBatch]);

  // Dynamic Browser / PWA Status Bar Synchronization (Pure White in Light Mode, #16181f in Dark Mode)
  useEffect(() => {
    const targetColor = isDarkMode ? '#16181f' : '#ffffff';
    setAppThemeColor(targetColor);

    const originalBodyBg = document.body.style.backgroundColor;
    document.body.style.backgroundColor = targetColor;

    return () => {
      document.body.style.backgroundColor = originalBodyBg;
    };
  }, [isDarkMode]);

  const concreteBatch = useMemo(() => {
    return batches.find((b) => b.id === concreteBatchId) || batches[0] || ({
      id: 'batch_testing_01',
      title: 'Testing Batch',
      price: 999,
      isPublished: true,
      originalPrice: 1999,
      validityDays: 365,
      category: 'Mathematics',
      allowGuestAccess: true,
    } as any);
  }, [batches, concreteBatchId]);

  const currentBatch = useMemo(() => {
    if (isAllBatchesSelected) {
      return {
        ...concreteBatch,
        id: ALL_BATCHES_CONTEXT_ID,
        title: 'All Batches (Global)',
        isPublished: true,
        isPrivateRosterOnly: false,
      } as any;
    }
    return concreteBatch;
  }, [isAllBatchesSelected, concreteBatch]);

  const currentBatchChapters = useMemo(() => {
    return chapters.filter((c) => c.batchId === concreteBatchId);
  }, [chapters, concreteBatchId]);

  const [selectedPublishChapterId, setSelectedPublishChapterId] = useState<string>('');

  useEffect(() => {
    if (currentBatchChapters.length > 0) {
      if (!selectedPublishChapterId || !currentBatchChapters.some((c) => c.id === selectedPublishChapterId)) {
        setSelectedPublishChapterId(currentBatchChapters[0].id);
      }
    } else {
      setSelectedPublishChapterId('');
    }
  }, [concreteBatchId, currentBatchChapters, selectedPublishChapterId]);

  const currentBatchEnrollments = useMemo(() => {
    if (isAllBatchesSelected) {
      const seen = new Set<string>();
      const allEnr: any[] = [];
      batches.forEach((b) => {
        getEnrollmentsForBatch(b.id).forEach((e) => {
          const k = `${e.batchId}:${e.userId}`;
          if (!seen.has(k)) {
            seen.add(k);
            allEnr.push(e);
          }
        });
      });
      return allEnr;
    }
    return getEnrollmentsForBatch(selectedBatchId);
  }, [isAllBatchesSelected, batches, selectedBatchId, getEnrollmentsForBatch]);

  const resolvedEnrolledStudentsCount = useMemo(() => {
    if (isAllBatchesSelected) {
      const sumReported = batches.reduce((acc, b) => acc + (b.enrolledStudentsCount || 0), 0);
      return Math.max(sumReported, currentBatchEnrollments.length, students.length);
    }
    const rawCount = concreteBatch.enrolledStudentsCount || 0;
    const rosterLen = currentBatchEnrollments.length;
    const reported = (currentBatchEnrollments as any).totalReported || 0;
    const isTestingBatch = concreteBatch.id === 'batch_testing_01' || selectedBatchId === 'batch_testing_01';
    const isExplorerBatch = concreteBatch.id === 'batch_explorer_01' || selectedBatchId === 'batch_explorer_01' || concreteBatch.title?.toLowerCase().includes('explorer');
    return Math.max(rawCount, rosterLen, reported, (isTestingBatch || isExplorerBatch) ? 4000 : 0);
  }, [isAllBatchesSelected, batches, students.length, concreteBatch, currentBatchEnrollments, selectedBatchId]);

  const currentBatchTests = useMemo(() => {
    if (isAllBatchesSelected) {
      const wsBatchIds = new Set(batches.map((b) => b.id));
      return (batchTests || []).filter((t) => wsBatchIds.has(t.batchId));
    }
    return (batchTests || []).filter((t) => t.batchId === selectedBatchId);
  }, [isAllBatchesSelected, batches, selectedBatchId, batchTests]);

  const concreteBatchTests = useMemo(() => {
    return (batchTests || []).filter((t) => t.batchId === concreteBatchId);
  }, [concreteBatchId, batchTests]);

  const activeBatchScopedTests = useMemo(() => {
    return filterTestsByActiveBatch({
      tests,
      batchTests,
      selectedBatchId,
      workspaceId: activeWorkspace.id,
    });
  }, [tests, batchTests, selectedBatchId, activeWorkspace.id]);

  const currentBatchTestIds = useMemo(() => {
    const s = new Set<string>();
    currentBatchTests.forEach((t) => {
      if (t.id) s.add(t.id);
      if (t.testId) s.add(t.testId);
      if ((t as any).originalTestId) s.add((t as any).originalTestId);
    });
    activeBatchScopedTests.forEach((t) => {
      if (t.id) s.add(t.id);
    });
    return s;
  }, [currentBatchTests, activeBatchScopedTests]);

  const batchEnrolledUids = useMemo(() => {
    return new Set(currentBatchEnrollments.map((e) => e.userId));
  }, [currentBatchEnrollments]);

  const batchEnrolledEmails = useMemo(() => {
    const set = new Set<string>();
    currentBatchEnrollments.forEach((e) => {
      if (e.studentEmail) set.add(e.studentEmail.toLowerCase());
    });
    return set;
  }, [currentBatchEnrollments]);

  // ==========================================
  // Global Roster & Device Auth States & Actions
  // ==========================================
  const [rosterSearch, setRosterSearch] = useState('');
  const [isAddStudentModalOpen, setIsAddStudentModalOpen] = useState(false);
  const [selectedStudentFor360, setSelectedStudentFor360] = useState<{
    id: string;
    name: string;
    email?: string;
    phone?: string;
    enrolledBatches: { batchId: string; batchTitle: string; status?: string }[];
  } | null>(null);
  const [studentContactInput, setStudentContactInput] = useState('');
  const [studentNameInput, setStudentNameInput] = useState('');
  const [studentValidityDays, setStudentValidityDays] = useState(365);
  const [studentEnrollBatchId, setStudentEnrollBatchId] = useState<string>(() => batches[0]?.id || 'batch_testing_01');
  const [isEnrollingStudent, setIsEnrollingStudent] = useState(false);
  const [pendingResetRequests, setPendingResetRequests] = useState<any[]>([]);
  const [processingResetId, setProcessingResetId] = useState<string | null>(null);
  const [deviceDetailsTarget, setDeviceDetailsTarget] = useState<{
    uid: string;
    name: string;
    email?: string;
    details: StudentDeviceDetails | null;
    loading: boolean;
  } | null>(null);

  const handleViewDeviceDetails = async (uid: string, name: string, email?: string) => {
    setDeviceDetailsTarget({ uid, name, email, details: null, loading: true });
    const details = await fetchStudentDeviceDetails(uid);
    setDeviceDetailsTarget((prev) =>
      prev && prev.uid === uid ? { ...prev, details, loading: false } : prev
    );
  };

  // Real-time listener for student hardware reset requests (visibility-aware to save Firestore reads)
  const seenPendingResetIdsRef = useRef<Set<string>>(new Set());
  const pendingResetInitializedRef = useRef(false);

  useEffect(() => {
    if (!db) return;
    let unsub: (() => void) | null = null;
    let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const attach = () => {
      if (disposed || unsub) return;
      try {
        const q = query(collection(db, 'device_reset_requests'), where('status', '==', 'pending'));
        unsub = onSnapshot(q, (snapshot) => {
          const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as any[];
          setPendingResetRequests(list);
          if (!pendingResetInitializedRef.current) {
            list.forEach((item) => seenPendingResetIdsRef.current.add(item.id));
            pendingResetInitializedRef.current = true;
          } else {
            const newlyAdded = list.filter((item) => !seenPendingResetIdsRef.current.has(item.id));
            newlyAdded.forEach((item) => seenPendingResetIdsRef.current.add(item.id));
            if (newlyAdded.length > 0) {
              const latest = newlyAdded[0];
              showSecurityToast(
                `New Device Reset Request from ${latest.studentName || latest.studentEmail || 'Student'}`
              );
            }
          }
        }, (err) => {
          console.warn('Device reset requests listener:', err);
        });
      } catch (e) {
        console.warn('Error setting up reset requests listener:', e);
      }
    };

    const detach = () => {
      if (unsub) {
        try {
          unsub();
        } catch {}
        unsub = null;
      }
    };

    const handleVisibility = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'hidden') {
        if (hiddenTimer) clearTimeout(hiddenTimer);
        hiddenTimer = setTimeout(() => {
          hiddenTimer = null;
          if (document.visibilityState === 'hidden') detach();
        }, 30_000);
      } else {
        if (hiddenTimer) {
          clearTimeout(hiddenTimer);
          hiddenTimer = null;
        }
        attach();
      }
    };

    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      attach();
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      disposed = true;
      if (hiddenTimer) clearTimeout(hiddenTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      detach();
    };
  }, []);

  const handleApproveDeviceReset = async (uid: string, studentName: string, requestId?: string) => {
    const targetKey = requestId || uid;
    if (processingResetId) return;
    setProcessingResetId(targetKey);
    try {
      const ok = await adminResetDeviceLock(uid, requestId);
      if (ok) {
        setPendingResetRequests((prev) => prev.filter((r) => r.id !== requestId && r.uid !== uid));
        showSecurityToast(`Device lock reset approved for ${studentName || uid}.`);
      } else {
        alert('Failed to approve device reset. Please check permissions.');
      }
    } catch (e: any) {
      alert('Error approving device reset: ' + (e?.message || e));
    } finally {
      setProcessingResetId(null);
    }
  };

  const globalStudentsList = useMemo(() => {
    const studentMap = new Map<string, {
      id: string;
      name: string;
      email?: string;
      phone?: string;
      enrolledBatches: { batchId: string; batchTitle: string; status: string }[];
      attemptCount: number;
      hasDeviceLock: boolean;
      status?: string;
    }>();

    (students || []).forEach(st => {
      studentMap.set(st.id, {
        id: st.id,
        name: st.name || 'Student',
        email: st.email || '',
        phone: st.phone || '',
        enrolledBatches: [],
        attemptCount: 0,
        hasDeviceLock: false,
        status: 'Active',
      });
    });

    (enrollments || []).forEach(enr => {
      const existing = studentMap.get(enr.userId) || {
        id: enr.userId,
        name: enr.studentName || 'Student',
        email: enr.studentEmail || '',
        phone: enr.studentPhone || '',
        enrolledBatches: [],
        attemptCount: 0,
        hasDeviceLock: Boolean((enr as any).deviceBoundId),
        status: enr.status || 'Active',
      };
      const batch = batches.find(b => b.id === enr.batchId);
      const batchTitle = batch ? batch.title : enr.batchId;
      if (!existing.enrolledBatches.some(b => b.batchId === enr.batchId)) {
        existing.enrolledBatches.push({
          batchId: enr.batchId,
          batchTitle,
          status: enr.status || 'Active'
        });
      }
      if ((enr as any).deviceBoundId) {
        existing.hasDeviceLock = true;
      }
      studentMap.set(enr.userId, existing);
    });

    (attempts || []).forEach(att => {
      if (att.userId && studentMap.has(att.userId)) {
        studentMap.get(att.userId)!.attemptCount += 1;
      }
    });

    return Array.from(studentMap.values());
  }, [students, enrollments, batches, attempts]);

  const [directoryViewScope, setDirectoryViewScope] = useState<'batch' | 'all'>('batch');

  const currentBatchStudents = useMemo(() => {
    return globalStudentsList.filter(s => {
      if (s.enrolledBatches && s.enrolledBatches.some(b => b.batchId === selectedBatchId)) return true;
      if (batchEnrolledUids.has(s.id)) return true;
      if (s.email && batchEnrolledEmails.has(s.email.toLowerCase())) return true;
      return false;
    });
  }, [globalStudentsList, selectedBatchId, batchEnrolledUids, batchEnrolledEmails]);

  const displayedDirectoryStudents = useMemo(() => {
    const baseList = directoryViewScope === 'batch' && !isAllBatchesSelected
      ? currentBatchStudents
      : globalStudentsList;
    if (!rosterSearch.trim()) return baseList;
    const q = rosterSearch.toLowerCase().trim();
    return baseList.filter(s =>
      (s.name && s.name.toLowerCase().includes(q)) ||
      (s.email && s.email.toLowerCase().includes(q)) ||
      (s.phone && s.phone.toLowerCase().includes(q))
    );
  }, [directoryViewScope, isAllBatchesSelected, currentBatchStudents, globalStudentsList, rosterSearch]);

  const filteredGlobalStudents = displayedDirectoryStudents;

  const filteredEnrollments = useMemo(() => {
    if (!rosterSearch.trim()) return currentBatchEnrollments;
    const q = rosterSearch.toLowerCase().trim();
    return currentBatchEnrollments.filter((e) =>
      (e.studentName && e.studentName.toLowerCase().includes(q)) ||
      (e.studentEmail && e.studentEmail.toLowerCase().includes(q)) ||
      (e.studentPhone && e.studentPhone.toLowerCase().includes(q))
    );
  }, [currentBatchEnrollments, rosterSearch]);

  const handleEnrollStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBatchId = studentEnrollBatchId || concreteBatchId;
    if (!studentContactInput.trim() || !targetBatchId) return;
    setIsEnrollingStudent(true);
    try {
      const result = enrollStudentByContact({
        contact: studentContactInput.trim(),
        batchId: targetBatchId,
        name: studentNameInput.trim() || undefined,
        validityDays: Number(studentValidityDays) || 365,
      });
      if (result.success) {
        showNotification(result.message || 'Student enrolled successfully!');
        setIsAddStudentModalOpen(false);
        setStudentContactInput('');
        setStudentNameInput('');
      } else {
        alert(result.message || 'Enrollment failed.');
      }
    } catch (err: any) {
      alert('Error enrolling student: ' + (err?.message || err));
    } finally {
      setIsEnrollingStudent(false);
    }
  };

  const handleResetDeviceLock = async (userId: string, studentName: string) => {
    if (processingResetId) return;
    if (window.confirm(`Reset device lock for ${studentName}? This will allow them to bind a new phone or laptop upon their next login.`)) {
      setProcessingResetId(userId);
      try {
        const ok = await adminResetDeviceLock(userId);
        if (ok) {
          setPendingResetRequests((prev) => prev.filter((r) => r.id !== userId && r.uid !== userId));
          showNotification(`Device lock reset for ${studentName}. New device registration permitted.`);
        } else {
          alert('Failed to reset device lock. Please check permissions.');
        }
      } finally {
        setProcessingResetId(null);
      }
    }
  };

  const handleRevokeEnrollment = (userId: string, studentName: string) => {
    if (window.confirm(`Revoke enrollment for ${studentName}?`)) {
      revokeStudentEnrollment(userId, concreteBatchId);
      showNotification(`Enrollment revoked for ${studentName}`);
    }
  };

  // ==========================================
  // Settings Tab States & Actions
  // ==========================================
  const [batchPrice, setBatchPrice] = useState<number>(currentBatch.price || 999);
  const [batchOriginalPrice, setBatchOriginalPrice] = useState<number>(currentBatch.originalPrice || 1999);
  const [batchValidityDays, setBatchValidityDays] = useState<number>(currentBatch.validityDays || 365);
  const [batchTitleInput, setBatchTitleInput] = useState<string>(currentBatch.title || '');
  const [batchCategoryInput, setBatchCategoryInput] = useState<string>(currentBatch.category || 'Mathematics');

  useEffect(() => {
    setBatchPrice(currentBatch.price || 999);
    setBatchOriginalPrice(currentBatch.originalPrice || 1999);
    setBatchValidityDays(currentBatch.validityDays || 365);
    setBatchTitleInput(currentBatch.title || '');
    setBatchCategoryInput(currentBatch.category || 'Mathematics');
  }, [currentBatch]);

  const handleSaveBatchSettings = () => {
    updateBatch(currentBatch.id, {
      title: batchTitleInput.trim() || currentBatch.title,
      category: batchCategoryInput.trim() || currentBatch.category,
      price: Number(batchPrice) || 0,
      originalPrice: Number(batchOriginalPrice) || 0,
      validityDays: Number(batchValidityDays) || 365,
    });
    showNotification(`Settings saved for "${currentBatch.title}".`);
  };

  const handleTogglePublishBatch = (isPublished: boolean) => {
    updateBatch(currentBatch.id, { isPublished });
    showNotification(
      isPublished
        ? `Batch "${currentBatch.title}" Published! Live to students & visitors.`
        : `Batch "${currentBatch.title}" set to Draft! Locked for students.`
    );
  };

  const handleToggleGuestAccess = () => {
    const nextState = !currentBatch.allowGuestAccess;
    updateBatch(currentBatch.id, { allowGuestAccess: nextState });
    showNotification(
      nextState
        ? `Guest access enabled for "${currentBatch.title}". Open to all visitors.`
        : `Guest access restricted for "${currentBatch.title}". Official roster admission required.`
    );
  };

  const handleToggleDrmShield = () => {
    const next = !securitySettings?.enableDrmScreenProtection;
    updateSecuritySettings({ enableDrmScreenProtection: next });
    showNotification(
      next
        ? 'DRM Screen Shield activated (Snipping tool blackout enabled).'
        : 'DRM Screen Shield disabled.'
    );
  };

  const handleToggleEncryption = () => {
    const next = securitySettings?.enableStorageEncryption === false;
    updateSecuritySettings({ enableStorageEncryption: next });
    showNotification(
      next
        ? 'Offline and local storage encryption enabled.'
        : 'Storage encryption set to standard.'
    );
  };

  const handleToggleWatermark = () => {
    const next = securitySettings?.enableDynamicWatermark === false;
    updateSecuritySettings({ enableDynamicWatermark: next });
    showNotification(
      next
        ? 'Video dynamic watermark enabled.'
        : 'Video dynamic watermark disabled.'
    );
  };

  const handleToggleTestShare = () => {
    const next = !securitySettings?.enableTestShareButton;
    updateSecuritySettings({ enableTestShareButton: next });
    showNotification(
      next
        ? 'Test Share button enabled. Visible on test detail pages.'
        : 'Test Share button disabled (hidden on test detail pages).'
    );
  };

  // ==========================================
  // 1. Adaptive Remedial Engine State
  // ==========================================
  const [selectedSourceTestIds, setSelectedSourceTestIds] = useState<string[]>([]);
  const [remedialTestSearch, setRemedialTestSearch] = useState<string>('');
  const [selectedCategories, setSelectedCategories] = useState<('wrong' | 'unattempted' | 'marked' | 'unmarked')[]>(['wrong', 'unattempted', 'marked']);
  const [customTitle, setCustomTitle] = useState<string>('Custom Practice Set');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number>(30);
  const [isDynamicMode, setIsDynamicMode] = useState<boolean>(false);
  const [isDispatching, setIsDispatching] = useState<boolean>(false);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'info' } | null>(null);

  const toggleCategory = (catId: 'wrong' | 'unattempted' | 'marked' | 'unmarked') => {
    setSelectedCategories((prev) => {
      if (prev.includes(catId)) {
        if (prev.length === 1) return prev; // Keep at least one category selected
        return prev.filter((c) => c !== catId);
      } else {
        return [...prev, catId];
      }
    });
  };

  const handleSelectAllCategories = () => {
    setSelectedCategories(['wrong', 'unattempted', 'marked']);
  };

  const handleSelectWrongOnly = () => {
    setSelectedCategories(['wrong']);
  };

  const handleSelectMarkedOnly = () => {
    setSelectedCategories(['marked']);
  };

  const handleSelectUnattemptedOnly = () => {
    setSelectedCategories(['unattempted']);
  };

  const handleSelectUnmarkedOnly = () => {
    setSelectedCategories(['unmarked']);
  };

  const handleSelectAllFourCategories = () => {
    setSelectedCategories(['wrong', 'unattempted', 'marked', 'unmarked']);
  };

  const showNotification = (message: string, type: 'success' | 'info' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 5000);
  };

  // Hydrated tests map for source tests (ensures full questions are loaded when test comes as lean pointer)
  const [hydratedTestsMap, setHydratedTestsMap] = useState<Record<string, MathTest>>({});

  // Background hydration for selected tests that have empty questions
  React.useEffect(() => {
    selectedSourceTestIds.forEach((id) => {
      const existing = tests.find((t) => t.id === id);
      const needsHydration = !existing?.questions || existing.questions.length === 0;
      if (needsHydration && !hydratedTestsMap[id]) {
        loadFullTestOnDemand(id, tests, currentUserId)
          .then((fullTest) => {
            if (fullTest && fullTest.questions && fullTest.questions.length > 0) {
              setHydratedTestsMap((prev) => ({ ...prev, [id]: fullTest }));
            }
          })
          .catch(() => {});
      }
    });
  }, [selectedSourceTestIds, tests, currentUserId, hydratedTestsMap]);

  // Prune selected source tests whenever switching Active Batch Context to keep selections strictly scoped
  React.useEffect(() => {
    if (isAllBatchesSelected) return;
    const validIds = new Set(activeBatchScopedTests.map((t) => t.id));
    setSelectedSourceTestIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [selectedBatchId, isAllBatchesSelected, activeBatchScopedTests]);

  const filteredRemedialSourceTests = useMemo(() => {
    const q = remedialTestSearch.trim().toLowerCase();
    if (!q) return activeBatchScopedTests;
    return activeBatchScopedTests.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.topic || '').toLowerCase().includes(q)
    );
  }, [activeBatchScopedTests, remedialTestSearch]);

  const selectedSourceTests = useMemo(() => {
    return activeBatchScopedTests
      .filter((t) => selectedSourceTestIds.includes(t.id))
      .map((t) => {
        const hydrated = hydratedTestsMap[t.id];
        if (hydrated && Array.isArray(hydrated.questions) && hydrated.questions.length > 0) {
          return hydrated;
        }
        return t;
      });
  }, [activeBatchScopedTests, selectedSourceTestIds, hydratedTestsMap]);

  // Cache of cloud student attempts fetched from Firestore test_leaderboards
  const [cloudCohortAttemptsMap, setCloudCohortAttemptsMap] = useState<Record<string, TestAttempt[]>>({});
  const [isLoadingCohort, setIsLoadingCohort] = useState<boolean>(false);
  const fetchingTestIdsRef = useRef<Set<string>>(new Set());

  // Background fetch cohort student attempts for source tests with debounce and deduplication (Only on remedial tab)
  React.useEffect(() => {
    if (activeTab !== 'remedial') return;
    if (selectedSourceTests.length === 0) return;

    selectedSourceTests.forEach((t) => {
      if (t && t.id && !cloudCohortAttemptsMap[t.id] && !fetchingTestIdsRef.current.has(t.id)) {
        fetchingTestIdsRef.current.add(t.id);
        fetchCohortAttemptsForTest(t, false, { includeGuests: true })
          .then((cloudList) => {
            setCloudCohortAttemptsMap((prev) => ({
              ...prev,
              [t.id]: cloudList || [],
            }));
          })
          .catch(() => {
            setCloudCohortAttemptsMap((prev) => ({
              ...prev,
              [t.id]: [],
            }));
          })
          .finally(() => {
            fetchingTestIdsRef.current.delete(t.id);
          });
      }
    });
  }, [selectedSourceTests, cloudCohortAttemptsMap, activeTab]);

  const combinedRemedialAttempts = useMemo(() => {
    const seenIds = new Set<string>();
    const combined: TestAttempt[] = [];

    // 1. Add all local student attempts across all accounts & guest profiles on this device
    try {
      const allLocal = getAllLocalAttemptsAcrossAccounts();
      allLocal.forEach((a) => {
        if (a && a.id && !seenIds.has(a.id)) {
          seenIds.add(a.id);
          combined.push(a);
        }
      });
    } catch {}

    // 2. Add fetched cohort student attempts (cloud + local leaderboards)
    selectedSourceTests.forEach((t) => {
      const cohortList = cloudCohortAttemptsMap[t.id] || [];
      cohortList.forEach((a) => {
        if (a && a.id && !seenIds.has(a.id)) {
          seenIds.add(a.id);
          combined.push(a);
        }
      });
    });

    // 3. Add passed-in master attempts
    attempts.forEach((a) => {
      if (a && a.id && !seenIds.has(a.id)) {
        seenIds.add(a.id);
        combined.push(a);
      }
    });

    // STRICT: Sort all attempts chronologically ascending so earliest (1st-ever) attempts are prioritized
    combined.sort((a, b) => new Date(a.completedAt || a.createdAt || 0).getTime() - new Date(b.completedAt || b.createdAt || 0).getTime());

    // Strictly filter attempts by the selected Active Batch Context (or keep all when 'all' is selected)
    return filterAttemptsByActiveBatch({
      attempts: combined,
      selectedBatchId,
      enrolledUserIds: batchEnrolledUids,
      enrolledEmails: batchEnrolledEmails,
      batchTestIds: currentBatchTestIds,
    });
  }, [selectedSourceTests, attempts, cloudCohortAttemptsMap, batchEnrolledUids, batchEnrolledEmails, selectedBatchId, currentBatchTestIds]);

  const cohortPreview = useMemo(() => {
    return previewRemedialCohort({
      sourceTests: selectedSourceTests,
      filterType: selectedCategories,
      allAttempts: combinedRemedialAttempts,
      currentStudentId: currentUserId || 'master-academic-admin',
      currentStudentName: currentUserName || 'Master Admin (Sanju)',
      currentUserEmail: currentUserEmail || MASTER_ADMIN_EMAIL,
    });
  }, [selectedSourceTests, selectedCategories, combinedRemedialAttempts, currentUserId, currentUserName, currentUserEmail]);

  const totalPointersInCohort = useMemo(() => {
    return cohortPreview.reduce((sum, s) => sum + s.matchingQuestionsCount, 0);
  }, [cohortPreview]);

  const [dispatchLedger, setDispatchLedger] = useState<AssignedRemedialTest[]>(() => {
    return getMasterDispatchLedger();
  });
  const [isSyncingLedger, setIsSyncingLedger] = useState<boolean>(false);

  const syncRemedialLedgerWithCloud = useCallback(async (showToast = false) => {
    setIsSyncingLedger(true);
    try {
      const ids = workspaceBatchIdsKey ? workspaceBatchIdsKey.split(',').filter(Boolean) : [];
      const ledger = await fetchMasterDispatchLedgerFromCloud(ids);
      if (Array.isArray(ledger)) {
        setDispatchLedger(ledger);
      }
      if (showToast) {
        showNotification('Synced remedial dispatch ledger with cloud.', 'info');
      }
    } catch {
    } finally {
      setIsSyncingLedger(false);
    }
  }, [workspaceBatchIdsKey]);

  // Keep dispatch ledger authoritatively synced across multiple Master devices on open & Remedial tab switch
  React.useEffect(() => {
    setDispatchLedger(getMasterDispatchLedger());
    syncRemedialLedgerWithCloud(false);
  }, [activeTab === 'remedial', syncRemedialLedgerWithCloud]);

  React.useEffect(() => {
    const handleLedgerUpdate = () => {
      setDispatchLedger(getMasterDispatchLedger());
    };
    window.addEventListener('remedial-tests-updated', handleLedgerUpdate);
    window.addEventListener('storage', handleLedgerUpdate);
    return () => {
      window.removeEventListener('remedial-tests-updated', handleLedgerUpdate);
      window.removeEventListener('storage', handleLedgerUpdate);
    };
  }, []);

  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');

  const workspaceDispatchLedger = useMemo(() => {
    return filterDispatchLedgerByActiveBatch(dispatchLedger, selectedBatchId, activeWorkspace.id);
  }, [dispatchLedger, selectedBatchId, activeWorkspace.id]);

  const filteredDispatchLedger = useMemo(() => {
    return workspaceDispatchLedger.filter((d) => {
      if (ledgerFilter === 'assigned') return !d.isUnassigned;
      if (ledgerFilter === 'unassigned') return Boolean(d.isUnassigned);
      return true;
    });
  }, [workspaceDispatchLedger, ledgerFilter]);

  const assignedCount = useMemo(() => {
    return workspaceDispatchLedger.filter((d) => !d.isUnassigned).length;
  }, [workspaceDispatchLedger]);

  const unassignedCount = useMemo(() => {
    return workspaceDispatchLedger.filter((d) => d.isUnassigned).length;
  }, [workspaceDispatchLedger]);

  const handleToggleAssignRemedial = async (asg: AssignedRemedialTest) => {
    const res = await toggleRemedialAssignmentStatus(asg.id);
    setDispatchLedger(getMasterDispatchLedger());
    showNotification(
      res.isAssigned
        ? `"${asg.title}" is now Assigned to ${asg.studentName}.`
        : `"${asg.title}" is now Unassigned (revoked from student).`,
      'info'
    );
  };

  const handleUnassignAllRemedial = async () => {
    const confirmMsg = isAllBatchesSelected
      ? 'Are you sure you want to unassign all dispatched practice sets across all batches?'
      : `Are you sure you want to unassign all dispatched practice sets in "${currentBatch.title}"?`;
    if (!window.confirm(confirmMsg)) {
      return;
    }
    const targetIds = workspaceDispatchLedger.filter((d) => !d.isUnassigned).map((d) => d.id);
    await unassignAllRemedialTests(targetIds);
    setDispatchLedger(getMasterDispatchLedger());
    showNotification(
      isAllBatchesSelected
        ? 'All practice sets have been unassigned from students.'
        : `Practice sets in "${currentBatch.title}" have been unassigned from students.`,
      'info'
    );
  };

  // Delete Confirmation Modal State
  const [deleteModal, setDeleteModal] = useState<{
    isOpen: boolean;
    isBulk: boolean;
    target?: AssignedRemedialTest | null;
  } | null>(null);

  const openDeleteModalForTest = (asg: AssignedRemedialTest) => {
    setDeleteModal({
      isOpen: true,
      isBulk: false,
      target: asg,
    });
  };

  const openDeleteModalForBulk = () => {
    setDeleteModal({
      isOpen: true,
      isBulk: true,
      target: null,
    });
  };

  const handleExecuteDelete = async (scope: RemedialDeleteScope) => {
    if (!deleteModal) return;
    const { isBulk, target } = deleteModal;
    setDeleteModal(null);

    if (isBulk) {
      const res = await deleteAllRemedialAssignments(scope, {
        batchIds: batches.map((b) => b.id),
        filterBatchId: selectedBatchId,
      });
      setDispatchLedger(getMasterDispatchLedger());
      showNotification(
        scope === 'both'
          ? `Deleted ${res.count} practice test(s) from both student accounts and Master Console.`
          : `Removed ${res.count} practice test(s) from Master Console ledger (students keep access).`,
        'info'
      );
    } else if (target) {
      const res = await deleteRemedialAssignment(target.id, target.studentId, target.studentEmail, scope);
      if (res.success) {
        setDispatchLedger(getMasterDispatchLedger());
        showNotification(
          scope === 'both'
            ? `Deleted "${target.title}" from both user and master account.`
            : `Removed "${target.title}" from master account only (student keeps access).`,
          'info'
        );
      } else {
        alert('Failed to delete practice test. Please try again.');
      }
    }
  };

  const toggleSourceTest = (testId: string) => {
    setSelectedSourceTestIds((prev) => {
      if (prev.includes(testId)) {
        return prev.filter((id) => id !== testId);
      } else {
        return [...prev, testId];
      }
    });
  };

  const handleSelectFirstThree = () => {
    setSelectedSourceTestIds(activeBatchScopedTests.slice(0, 3).map((t) => t.id));
  };

  const handleSelectAll = () => {
    setSelectedSourceTestIds(activeBatchScopedTests.map((t) => t.id));
  };

  const handleClearSelection = () => {
    setSelectedSourceTestIds([]);
  };

  const handleDispatchRemedial = async () => {
    if (isDispatching) return;
    if (selectedSourceTests.length === 0) {
      alert('Please select at least 1 source test.');
      return;
    }

    setIsDispatching(true);
    try {
      // Pull any remote deletions/changes first so multi-device state stays consistent before creating a directive
      await fetchMasterDispatchLedgerFromCloud(batches.map((b) => b.id)).catch(() => {});
      const categoryLabel = selectedCategories.map((c) => c.toUpperCase()).join(' + ');
      const result = await dispatchAdaptiveRemedialTests({
        sourceTests: selectedSourceTests,
        filterType: selectedCategories,
        customTitle: customTitle.trim() || `Custom Practice Set (${categoryLabel})`,
        timeLimitMinutes: Number(timeLimitMinutes) || 30,
        allAttempts: combinedRemedialAttempts,
        currentStudentId: currentUserId || 'master-academic-admin',
        currentStudentName: currentUserName || 'Master Admin (Sanju)',
        isDynamic: isDynamicMode,
        batchId: !isAllBatchesSelected ? selectedBatchId : undefined,
      });

      if (result.success) {
        setDispatchLedger(getMasterDispatchLedger());
        showNotification(
          `Dispatched 1 shared directive covering ${result.dispatchedCount} student(s) (~${result.totalPointers} personalized questions computed client-side).`
        );
      }
    } catch (err: any) {
      console.error('Dispatch error:', err);
      alert('Failed to dispatch tests: ' + (err?.message || err));
    } finally {
      setIsDispatching(false);
    }
  };

  // ==========================================
  // 2. Per-Test Cohort Performance State
  // ==========================================
  const [selectedAnalyticsTestId, setSelectedAnalyticsTestId] = useState<string>(() => {
    return tests[0]?.id || '';
  });
  const [analyticsSearchQuery, setAnalyticsSearchQuery] = useState<string>('');
  const [analyticsModeFilter, setAnalyticsModeFilter] = useState<'all' | 'online' | 'omr'>('all');
  const [analyticsAudienceFilter, setAnalyticsAudienceFilter] = useState<'all' | 'enrolled' | 'guests'>('all');
  const [analyticsTestSearchFilter, setAnalyticsTestSearchFilter] = useState<string>('');
  const [showAllTestsList, setShowAllTestsList] = useState<boolean>(false);
  const [heatmapDisplayMode, setHeatmapDisplayMode] = useState<'firstRow' | 'full'>('firstRow');
  const [selectedTierFilter, setSelectedTierFilter] = useState<string | null>(null);
  const [selectedQuadrantFilter, setSelectedQuadrantFilter] = useState<string | null>(null);

  const filteredAnalyticsTests = useMemo(() => {
    if (!analyticsTestSearchFilter.trim()) return activeBatchScopedTests;
    const q = analyticsTestSearchFilter.toLowerCase().trim();
    return activeBatchScopedTests.filter((t) =>
      (t.title && t.title.toLowerCase().includes(q)) ||
      (t.id && t.id.toLowerCase().includes(q))
    );
  }, [activeBatchScopedTests, analyticsTestSearchFilter]);

  const currentAnalyticsTestIndex = useMemo(() => {
    return activeBatchScopedTests.findIndex((t) => t.id === selectedAnalyticsTestId);
  }, [activeBatchScopedTests, selectedAnalyticsTestId]);

  const handleSelectPrevAnalyticsTest = () => {
    if (currentAnalyticsTestIndex > 0) {
      setSelectedAnalyticsTestId(activeBatchScopedTests[currentAnalyticsTestIndex - 1].id);
    }
  };

  const handleSelectNextAnalyticsTest = () => {
    if (currentAnalyticsTestIndex < activeBatchScopedTests.length - 1 && currentAnalyticsTestIndex >= 0) {
      setSelectedAnalyticsTestId(activeBatchScopedTests[currentAnalyticsTestIndex + 1].id);
    }
  };

  const selectedAnalyticsTest = useMemo(() => {
    if (selectedAnalyticsTestId) {
      const match = activeBatchScopedTests.find((t) => t.id === selectedAnalyticsTestId);
      if (match) return match;
    }
    return activeBatchScopedTests[0] || null;
  }, [activeBatchScopedTests, selectedAnalyticsTestId]);

  React.useEffect(() => {
    if (activeBatchScopedTests.length > 0) {
      if (!activeBatchScopedTests.some((t) => t.id === selectedAnalyticsTestId)) {
        setSelectedAnalyticsTestId(activeBatchScopedTests[0].id);
      }
    } else if (selectedAnalyticsTestId) {
      setSelectedAnalyticsTestId('');
    }
  }, [selectedBatchId, activeBatchScopedTests]);

  // Fetch cloud cohort student attempts for the selected analytics test (Only when viewing Analytics tab)
  React.useEffect(() => {
    if (!selectedAnalyticsTest || !selectedAnalyticsTest.id) return;
    if (activeTab !== 'analytics') return;
    const testId = selectedAnalyticsTest.id;
    const analyticsKey = `${testId}__guests`;
    if (cloudCohortAttemptsMap[analyticsKey]) return;

    setIsLoadingCohort(true);
    fetchCohortAttemptsForTest(selectedAnalyticsTest, false, { includeGuests: true })
      .then((cloudList) => {
        setCloudCohortAttemptsMap((prev) => ({
          ...prev,
          [analyticsKey]: cloudList,
        }));
      })
      .catch(() => {})
      .finally(() => {
        setIsLoadingCohort(false);
      });
  }, [selectedAnalyticsTest, cloudCohortAttemptsMap, activeTab]);

  const [isRefreshingCohort, setIsRefreshingCohort] = useState<boolean>(false);

  const handleRefreshAnalyticsCohort = async () => {
    if (!selectedAnalyticsTest || !selectedAnalyticsTest.id) return;
    const testId = selectedAnalyticsTest.id;
    const analyticsKey = `${testId}__guests`;
    setIsRefreshingCohort(true);
    try {
      const cloudList = await fetchCohortAttemptsForTest(selectedAnalyticsTest, true, { includeGuests: true });
      setCloudCohortAttemptsMap((prev) => ({
        ...prev,
        [analyticsKey]: cloudList,
      }));
      showNotification(`Refreshed student attempts for "${selectedAnalyticsTest.title}".`, 'info');
    } catch {
      alert('Could not refresh attempts. Please try again.');
    } finally {
      setIsRefreshingCohort(false);
    }
  };

  const combinedAnalyticsAttempts = useMemo(() => {
    if (!selectedAnalyticsTest) return attempts;
    const cloudList = cloudCohortAttemptsMap[`${selectedAnalyticsTest.id}__guests`] || [];
    const seenIds = new Set<string>();
    const combined: TestAttempt[] = [];

    cloudList.forEach((a) => {
      if (a && a.id && !seenIds.has(a.id)) {
        seenIds.add(a.id);
        combined.push(a);
      }
    });

    attempts.forEach((a) => {
      if (a && a.id && !seenIds.has(a.id)) {
        seenIds.add(a.id);
        combined.push(a);
      }
    });

    // Strictly filter attempts by the selected Active Batch Context (or keep all when 'all' is selected)
    return filterAttemptsByActiveBatch({
      attempts: combined,
      selectedBatchId,
      enrolledUserIds: batchEnrolledUids,
      enrolledEmails: batchEnrolledEmails,
      batchTestIds: currentBatchTestIds,
    });
  }, [selectedAnalyticsTest, attempts, cloudCohortAttemptsMap, batchEnrolledUids, batchEnrolledEmails, selectedBatchId, currentBatchTestIds]);

  const testCohortAnalytics: PerTestCohortAnalytics | null = useMemo(() => {
    if (!selectedAnalyticsTest) return null;
    return getPerTestCohortAnalytics(selectedAnalyticsTest, combinedAnalyticsAttempts);
  }, [selectedAnalyticsTest, combinedAnalyticsAttempts]);

  const filteredStudentRows = useMemo(() => {
    if (!testCohortAnalytics) return [];
    return testCohortAnalytics.studentRows.filter((row) => {
      const matchesSearch = row.studentName.toLowerCase().includes(analyticsSearchQuery.toLowerCase()) ||
        (row.studentEmail && row.studentEmail.toLowerCase().includes(analyticsSearchQuery.toLowerCase()));
      const matchesMode = analyticsModeFilter === 'all' || row.attemptMode === analyticsModeFilter;
      const matchesAudience =
        analyticsAudienceFilter === 'all' ||
        (analyticsAudienceFilter === 'guests' ? Boolean(row.isGuest) : !row.isGuest);

      // Score Tier filter from interactive histogram bars
      let matchesTier = true;
      if (selectedTierFilter) {
        const p = row.percentage;
        if (selectedTierFilter === 'top') matchesTier = p >= 90;
        else if (selectedTierFilter === 'good') matchesTier = p >= 75 && p < 90;
        else if (selectedTierFilter === 'avg') matchesTier = p >= 60 && p < 75;
        else if (selectedTierFilter === 'dev') matchesTier = p >= 40 && p < 60;
        else if (selectedTierFilter === 'critical') matchesTier = p < 40;
      }

      // Cognitive Speed vs Accuracy Quadrant filter
      let matchesQuadrant = true;
      if (selectedQuadrantFilter) {
        const medianTime = testCohortAnalytics.averageTimeSeconds || 1800;
        const isAccurate = row.percentage >= 60;
        const isFast = row.timeSpentSeconds <= medianTime;
        if (selectedQuadrantFilter === 'q1') matchesQuadrant = isFast && isAccurate;
        else if (selectedQuadrantFilter === 'q2') matchesQuadrant = !isFast && isAccurate;
        else if (selectedQuadrantFilter === 'q3') matchesQuadrant = isFast && !isAccurate;
        else if (selectedQuadrantFilter === 'q4') matchesQuadrant = !isFast && !isAccurate;
      }

      return matchesSearch && matchesMode && matchesAudience && matchesTier && matchesQuadrant;
    });
  }, [testCohortAnalytics, analyticsSearchQuery, analyticsModeFilter, analyticsAudienceFilter, selectedTierFilter, selectedQuadrantFilter]);

  const [isExportingSheets, setIsExportingSheets] = useState(false);
  const [exportedSheetResult, setExportedSheetResult] = useState<GoogleSheetsReportExportResult | null>(null);
  const [sheetsExportError, setSheetsExportError] = useState<string | null>(null);
  const [isSyncingAppsScript, setIsSyncingAppsScript] = useState(false);
  const [appsScriptMessage, setAppsScriptMessage] = useState<string | null>(null);
  const [appsScriptError, setAppsScriptError] = useState<string | null>(null);
  const activeAnalyticsTestIdRef = useRef(selectedAnalyticsTestId);
  activeAnalyticsTestIdRef.current = selectedAnalyticsTestId;

  const linkedSheetRecord: LinkedTestSheetRecord | null = useMemo(() => {
    if (!selectedAnalyticsTestId || !isFeatureEnabled('MASTER_SHEETS_LINKED_SYNC')) return null;
    return getLinkedTestSheetRecord(selectedAnalyticsTestId, activeWorkspaceId);
  }, [selectedAnalyticsTestId, activeWorkspaceId, exportedSheetResult]);

  useEffect(() => {
    setExportedSheetResult(null);
    setSheetsExportError(null);
    setAppsScriptMessage(null);
    setAppsScriptError(null);
  }, [selectedAnalyticsTestId, selectedBatchId]);

  const buildAnalyticsFilterLabel = () => {
    const filterParts = [
      currentBatch?.title || 'All Batches (Global)',
      analyticsModeFilter !== 'all' ? `Mode: ${analyticsModeFilter.toUpperCase()}` : null,
      analyticsAudienceFilter !== 'all' ? `Audience: ${analyticsAudienceFilter}` : null,
      selectedTierFilter ? `Tier: ${selectedTierFilter}` : null,
      selectedQuadrantFilter ? `Quadrant: ${selectedQuadrantFilter.toUpperCase()}` : null,
      analyticsSearchQuery.trim() ? `Search: "${analyticsSearchQuery.trim()}"` : null,
    ].filter(Boolean);
    return filterParts.join(' | ');
  };

  const handleExportToGoogleSheets = async (forceNewSheet = false) => {
    if (isExportingSheets) return;
    if (!testCohortAnalytics || filteredStudentRows.length === 0) {
      setSheetsExportError('No matching attempt records in the current view to export.');
      setExportedSheetResult(null);
      return;
    }

    const requestTestId = testCohortAnalytics.testId;
    setIsExportingSheets(true);
    setSheetsExportError(null);
    try {
      const result = await exportCohortReportToGoogleSheets(testCohortAnalytics, {
        filterLabel: buildAnalyticsFilterLabel(),
        rows: filteredStudentRows,
        preferredEmail: currentUserEmail || undefined,
        workspaceId: activeWorkspaceId,
        forceNewSheet,
      });
      if (activeAnalyticsTestIdRef.current !== requestTestId) return;
      setExportedSheetResult(result);
    } catch (err: any) {
      if (activeAnalyticsTestIdRef.current !== requestTestId) return;
      setExportedSheetResult(null);
      setSheetsExportError(err?.message || 'Failed to export test report to Google Sheets.');
    } finally {
      setIsExportingSheets(false);
    }
  };

  const handlePushToAppsScriptBridge = async () => {
    if (isSyncingAppsScript) return;
    if (!testCohortAnalytics || filteredStudentRows.length === 0) {
      setAppsScriptError('No matching attempt records in the current view to sync.');
      setAppsScriptMessage(null);
      return;
    }

    const requestTestId = testCohortAnalytics.testId;
    setIsSyncingAppsScript(true);
    setAppsScriptError(null);
    setAppsScriptMessage(null);
    try {
      const sheetData = buildTestReportSheetData(testCohortAnalytics, {
        filterLabel: buildAnalyticsFilterLabel(),
        rows: filteredStudentRows,
      });
      const res = await cfPushToAppsScriptBridge({
        action: 'sync_test_report',
        workspaceId: activeWorkspaceId,
        testId: requestTestId,
        data: {
          ...sheetData,
          spreadsheetId: linkedSheetRecord?.spreadsheetId || undefined,
        },
      });
      if (activeAnalyticsTestIdRef.current !== requestTestId) return;
      if (!res.ok) {
        setAppsScriptError(res.error || 'Apps Script bridge sync failed.');
      } else {
        setAppsScriptMessage(
          `Encrypted Apps Script sync completed (${filteredStudentRows.length} student rows).`
        );
      }
    } catch (err: any) {
      if (activeAnalyticsTestIdRef.current !== requestTestId) return;
      setAppsScriptError(err?.message || 'Apps Script bridge sync failed.');
    } finally {
      setIsSyncingAppsScript(false);
    }
  };

  const handleExportCsv = () => {
    if (!testCohortAnalytics || testCohortAnalytics.studentRows.length === 0) {
      alert('No attempt records to export for this test.');
      return;
    }

    const headers = ['Student Name', 'Student Email', 'Attempt Mode', 'Score', 'Total Points', 'Percentage', 'Time Spent (s)', 'Wrong Questions', 'Completed Date'];
    const rows = testCohortAnalytics.studentRows.map((r) => [
      `"${r.studentName.replace(/"/g, '""')}"`,
      `"${(r.studentEmail || '').replace(/"/g, '""')}"`,
      r.attemptMode.toUpperCase(),
      r.score,
      r.totalPoints,
      `${r.percentage}%`,
      r.timeSpentSeconds,
      `"${r.wrongQuestionNumbers.join(', ')}"`,
      `"${new Date(r.completedAt).toLocaleString()}"`,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${testCohortAnalytics.testTitle.replace(/\s+/g, '_')}_cohort_performance.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ==========================================
  // 3. Publishing & Test Bank State
  // ==========================================
  const [publishingSearch, setPublishingSearch] = useState<string>('');
  const [publishedTestIds, setPublishedTestIds] = useState<string[]>(() => {
    return getMasterPublishedTestIds();
  });

  // Sync published tests state reactively (0 reads on mount, kept synced by App.tsx real-time listener)
  React.useEffect(() => {
    const handleUpdate = () => {
      setPublishedTestIds(getMasterPublishedTestIds());
      if (selectedBatchId) {
        loadCurriculumForBatch(selectedBatchId);
      }
    };
    window.addEventListener('tests-published-updated', handleUpdate);
    window.addEventListener('batch-tests-updated', handleUpdate);

    return () => {
      window.removeEventListener('tests-published-updated', handleUpdate);
      window.removeEventListener('batch-tests-updated', handleUpdate);
    };
  }, [selectedBatchId, loadCurriculumForBatch]);

  const handleTogglePublish = async (test: MathTest) => {
    const isPublishedInBatch = concreteBatchTests.some(
      (t) =>
        t.testId === test.id ||
        (t as any).id === test.id ||
        (t as any).originalTestId === test.id ||
        (t.title && test.title && t.title.trim().toLowerCase() === test.title.trim().toLowerCase())
    );

    if (isPublishedInBatch) {
      // 1. Cleanly delete and unpublish from selected concrete batch
      deleteBatchTest(concreteBatchId, test.id, test.title);

      showNotification(`"${test.title}" is now unpublished from "${concreteBatch.title}".`, 'info');
    } else {
      // 1. Resolve destination chapter in the concrete batch
      const targetChapterId = selectedPublishChapterId || currentBatchChapters[0]?.id || null;
      const targetChapterObj = currentBatchChapters.find((c) => c.id === targetChapterId);

      // 2. Publish to batch catalog chunk and bind to target chapter
      const dur = getTestDurationMinutes(test);
      addTestToBatchCatalog({
        testId: test.id,
        batchId: concreteBatchId,
        chapterId: targetChapterId,
        title: test.title,
        topic: test.topic || targetChapterObj?.title || 'General Mathematics',
        difficulty: (test.difficulty as any) || 'medium',
        timeLimitMinutes: dur,
        questionCount: test.questions?.length || (test as any).questionCount || 30,
        passingScorePercentage: test.passingScorePercentage || 40,
      });

      // 3. Sync strictly to batch cloud catalog (batches/{batchId}/tests/{testId})
      await publishTestToBatchCatalog(concreteBatchId, test).catch(() => {});

      const folderName = targetChapterObj?.title ? ` (Folder: ${targetChapterObj.title})` : '';
      showNotification(`"${test.title}" published into "${concreteBatch.title}"${folderName}!`, 'info');
    }
  };

  const consoleNavGroups: Array<{
    groupLabel: string;
    items: Array<{
      id: MasterConsoleNavTab;
      label: string;
      mobileLabel: string;
      title: string;
      subtitle: string;
      icon: React.ComponentType<{ className?: string }>;
      iconColor?: string;
      badge?: string;
      mobileBadge?: number;
      alertDot?: boolean;
    }>;
  }> = [
    {
      groupLabel: 'Students & Access',
      items: [
        {
          id: 'roster',
          label: 'Batch Students',
          mobileLabel: 'Students',
          title: 'Global Students & Device Locks',
          subtitle: `${currentBatch.title} Student Directory (${resolvedEnrolledStudentsCount.toLocaleString()})`,
          icon: Users,
          badge: resolvedEnrolledStudentsCount.toLocaleString(),
          mobileBadge: resolvedEnrolledStudentsCount,
          alertDot: pendingResetRequests.length > 0,
        },
        {
          id: 'team',
          label: 'Team & Access',
          mobileLabel: 'Team & Access',
          title: 'Manage Team Admins & Institute Workspaces',
          subtitle: 'Team Admins & Institute Workspaces',
          icon: ShieldCheck,
          iconColor: 'text-purple-500',
          badge: String(activeWorkspace.teamAdminEmails.length),
          mobileBadge: activeWorkspace.teamAdminEmails.length,
        },
        {
          id: 'settings',
          label: 'Security & Policies',
          mobileLabel: 'Security',
          title: 'Security & Policies',
          subtitle: 'Platform Security, Visual DRM & Institutional Policies',
          icon: ShieldCheck,
          iconColor: 'text-emerald-500',
        },
      ],
    },
    {
      groupLabel: 'Tests & Insights',
      items: [
        {
          id: 'elevate_ai',
          label: 'Elevate AI',
          mobileLabel: 'Elevate AI',
          title: 'Elevate AI Command & Intelligence',
          subtitle: 'Zero-Waste Cross-Database Command & Analytics',
          icon: Sparkles,
          iconColor: 'text-indigo-500',
          badge: 'AI',
        },
        {
          id: 'remedial',
          label: 'Adaptive Remedial',
          mobileLabel: 'Remedial',
          title: 'Adaptive Remedial Engine',
          subtitle: 'Adaptive Remedial Engine',
          icon: Zap,
          iconColor: 'text-amber-500',
          badge: 'Auto',
        },
        {
          id: 'analytics',
          label: 'Per-Test Analytics',
          mobileLabel: 'Analytics',
          title: 'Per-Test Performance Analytics',
          subtitle: 'Per-Test Performance Analytics',
          icon: BarChart3,
          iconColor: 'text-indigo-500',
        },
        {
          id: 'publishing',
          label: 'Publish to Students',
          mobileLabel: 'Publish',
          title: 'Publish Tests to Students',
          subtitle: 'Global Test Publishing Catalog',
          icon: BookOpen,
          iconColor: 'text-emerald-500',
          badge: `${currentBatchTests.length}/${tests.length}`,
          mobileBadge: currentBatchTests.length,
        },
      ],
    },
    {
      groupLabel: 'Platform',
      items: [
        {
          id: 'storefront',
          label: 'App Store Page',
          mobileLabel: 'App Store',
          title: 'Preview & Edit Public App Store Page',
          subtitle: 'Public App Info, Screenshots & Download Page',
          icon: Smartphone,
          iconColor: 'text-emerald-600',
        },
        {
          id: 'ux_audit',
          label: 'MCB UX Audit',
          mobileLabel: 'UX Audit',
          title: 'MCB UI Performance & Visual Audit',
          subtitle: 'MCB UI Performance & Human/Turbo Visual Audit',
          icon: Activity,
          iconColor: 'text-cyan-500',
        },
      ],
    },
  ];
  const consoleNavItems = consoleNavGroups.flatMap((g) => g.items);
  const activeTabMeta = consoleNavItems.find((item) => item.id === activeTab);

  return (
    <div className="fixed inset-0 h-[100dvh] w-screen bg-white dark:bg-[#0b0c10] overflow-hidden flex z-30 select-none">
      
      {/* Left Command Rail (Desktop Collapsible Studio Sidebar) */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-white dark:bg-[#16181f] border-r border-slate-100 dark:border-zinc-800/70 z-20 transition-[transform,opacity,background-color,color] duration-300 ease-in-out ${
          isDesktopSidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        {/* Sidebar Top: Brand & Collapse Toggle */}
        <div className={`px-3 pt-3 pb-2.5 flex items-center shrink-0 ${
          isDesktopSidebarCollapsed ? 'justify-center' : 'justify-between'
        }`}>
          <div className={`flex items-center gap-2.5 min-w-0 ${isDesktopSidebarCollapsed ? 'hidden' : ''}`}>
            <div className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center shrink-0">
              <Crown className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm font-extrabold text-[#1f1f1f] dark:text-[#f0f3f8] tracking-tight truncate">
                  {APP_BRAND.name} Master
                </h1>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" title="System Live" />
              </div>
              <p className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium truncate">
                Admin Studio
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleDesktopSidebar}
            className="w-8 h-8 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#1e1f20] text-slate-600 dark:text-zinc-300 flex items-center justify-center border-none cursor-pointer transition active:scale-95 shrink-0"
            title={isDesktopSidebarCollapsed ? `${APP_BRAND.name} Master — Expand Sidebar` : 'Collapse Sidebar'}
            aria-label={isDesktopSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
          >
            {isDesktopSidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {/* Active Batch Context */}
        <div className={`px-3 pb-3 shrink-0 ${isDesktopSidebarCollapsed ? 'px-2 text-center' : ''}`}>
          {!isDesktopSidebarCollapsed ? (
            <div className="p-2.5 rounded-2xl bg-slate-50/80 dark:bg-zinc-900/50 space-y-1.5">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider">
                  Batch Context
                </span>
                <span className={`text-[10px] font-bold tabular-nums ${
                  isAllBatchesSelected
                    ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                    : currentBatch.isPrivateRosterOnly
                    ? 'text-amber-600 dark:text-amber-400'
                    : currentBatch.isPublished ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                }`}>
                  {isAllBatchesSelected
                    ? 'Global'
                    : currentBatch.isPrivateRosterOnly
                    ? 'Secret'
                    : currentBatch.isPublished ? 'Live' : 'Draft'}
                </span>
              </div>
              <div className="relative">
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  aria-label="Select Active Batch Context"
                  className="w-full appearance-none pl-2.5 pr-7 py-1.5 rounded-xl bg-white dark:bg-[#1e2026] text-xs font-bold text-slate-800 dark:text-zinc-100 border border-slate-200/80 dark:border-zinc-700/80 outline-none cursor-pointer hover:border-blue-500 transition"
                >
                  <option value={ALL_BATCHES_CONTEXT_ID}>
                    🌐 All Batches (Global)
                  </option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} (₹{b.price})
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 absolute right-2 top-2 text-slate-500 pointer-events-none" />
              </div>
              <div className="flex items-center gap-2 px-0.5 text-[11px] text-slate-500 dark:text-zinc-400 font-medium tabular-nums">
                <span>{resolvedEnrolledStudentsCount.toLocaleString()} Students</span>
                <span>•</span>
                <span>{activeBatchScopedTests.length} Tests</span>
              </div>
            </div>
          ) : (
            <div className="flex justify-center py-1" title={`${currentBatch.title} (${resolvedEnrolledStudentsCount.toLocaleString()} Students, ${activeBatchScopedTests.length} Tests)`}>
              <span className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center text-[10px] font-black uppercase">
                {currentBatch.title.slice(0, 2)}
              </span>
            </div>
          )}
        </div>

        {/* Grouped Navigation Menu */}
        <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-4 [scrollbar-width:thin]">
          {consoleNavGroups.map((group) => (
            <div key={group.groupLabel} className="space-y-1">
              {!isDesktopSidebarCollapsed && (
                <span className="text-[10px] font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-wider px-2.5 block mb-1">
                  {group.groupLabel}
                </span>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    title={item.title}
                    className={`w-full px-2.5 py-2 rounded-xl text-xs font-bold flex items-center transition border-0 cursor-pointer ${
                      isDesktopSidebarCollapsed ? 'justify-center px-0' : 'justify-between gap-2'
                    } ${
                      isActive
                        ? 'bg-[#0b57d0] text-white shadow-xs'
                        : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-100/80 dark:hover:bg-zinc-800/60 bg-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : (item.iconColor || '')}`} />
                      {!isDesktopSidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </div>
                    {!isDesktopSidebarCollapsed && (item.badge || item.alertDot) && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.alertDot && (
                          <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" title={`${pendingResetRequests.length} pending device unlock requests`} />
                        )}
                        {item.badge && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-200/70 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                          }`}>
                            {item.badge}
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Minimal Admin Attribution Footer (no duplicate theme/exit buttons) */}
        {!isDesktopSidebarCollapsed && (
          <div className="px-3.5 py-2.5 border-t border-slate-100 dark:border-zinc-800/70 shrink-0">
            <p className="text-[11px] font-bold text-slate-800 dark:text-zinc-200 truncate">
              {currentUserName || 'Superadmin'}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium truncate">
              {currentUserEmail || MASTER_ADMIN_EMAIL}
            </p>
          </div>
        )}
      </aside>

      {/* Main Right Administrative Workstation */}
      <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0 bg-white dark:bg-[#0b0c10]">
        {/* Minimal Master Command Header */}
        <header className="pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.35rem)] lg:pt-2.5 pb-2 px-3 sm:px-6 bg-white dark:bg-[#16181f] border-b border-slate-100 dark:border-zinc-800/70 flex items-center justify-between gap-2 sm:gap-3 shrink-0 z-10">
          <div className="flex items-center gap-2 min-w-0">
            {/* Mobile Compact Brand + Inline Batch Switcher */}
            <div className="lg:hidden flex items-center gap-1.5 min-w-0">
              <Crown className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="font-extrabold text-sm text-[#1f1f1f] dark:text-[#f0f3f8] shrink-0">
                Master
              </span>
              <div className="relative min-w-0">
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  aria-label="Select Active Batch"
                  className="appearance-none max-w-[145px] truncate pl-2.5 pr-6 py-1 rounded-full bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/15 text-[11px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] border-0 outline-none cursor-pointer"
                >
                  <option value={ALL_BATCHES_CONTEXT_ID}>All Batches</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3 h-3 absolute right-2 top-1/2 -translate-y-1/2 text-[#0b57d0] dark:text-[#a8c7fa] pointer-events-none" />
              </div>
            </div>

            {/* Desktop Dynamic Breadcrumbs */}
            <div className="hidden lg:flex items-center space-x-2 text-xs font-bold truncate">
              <span className="text-slate-700 dark:text-zinc-200 font-extrabold text-sm">Master Console</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-[#0b57d0] dark:text-[#a8c7fa] truncate">{currentBatch.title}</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-slate-600 dark:text-zinc-300 truncate">
                {activeTabMeta?.subtitle || ''}
              </span>
            </div>
          </div>

          {/* Right Header: Sign In (if guest), Single Theme Toggle & Single Exit */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(!auth.currentUser || !auth.currentUser.email) && (
              <button
                type="button"
                onClick={async () => {
                  if (onSignIn) {
                    onSignIn();
                  } else {
                    try {
                      await signInWithGoogle();
                    } catch (e) {
                      console.warn('Google sign in error:', e);
                    }
                  }
                }}
                className="h-8 px-3 rounded-full bg-[#f0f4f9] hover:bg-[#e1e7f0] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] text-[#1f1f1f] dark:text-[#e3e3e3] border-0 flex items-center gap-1.5 text-xs font-bold cursor-pointer transition shadow-none"
              >
                <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                </svg>
                <span className="hidden sm:inline">Sign In</span>
              </button>
            )}

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="w-8 h-8 rounded-full bg-[#f0f4f9] hover:bg-[#e1e7f0] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] flex items-center justify-center cursor-pointer border-0 transition text-[#1f1f1f] dark:text-[#e3e3e3]"
                title="Toggle Theme"
                aria-label="Toggle Theme"
              >
                {isDarkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-[#0b57d0]" />}
              </button>
            )}

            <button
              type="button"
              onClick={onBack}
              className="h-8 px-3 rounded-full bg-rose-50/90 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1 cursor-pointer border-0 transition active:scale-95"
              title="Exit Master Console"
            >
              <X className="w-3.5 h-3.5" />
              <span>Exit</span>
            </button>
          </div>
        </header>

        {/* Mobile Material Design 3 1-Tap Horizontal Tab Strip */}
        <div className="lg:hidden flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-[#16181f] border-b border-slate-100 dark:border-zinc-800/70 overflow-x-auto scrollbar-none shrink-0 z-10">
          {consoleNavItems.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-8 px-3 rounded-full flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0 transition cursor-pointer border-0 outline-none active:scale-95 ${
                  isActive
                    ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#062e6f] font-bold shadow-xs'
                    : 'bg-[#f0f4f9] hover:bg-[#e1e7f0] text-[#444746] hover:text-[#1f1f1f] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] dark:text-[#c4c7c5] dark:hover:text-white font-semibold'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-white dark:text-[#062e6f]' : ''}`} />
                <span>{tab.mobileLabel}</span>
                {typeof tab.mobileBadge === 'number' && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                    isActive ? 'bg-white/25 text-white dark:bg-[#062e6f]/25 dark:text-[#062e6f]' : 'bg-black/8 dark:bg-white/10 text-[#444746] dark:text-[#c4c7c5]'
                  }`}>
                    {tab.mobileBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Global In-App Toast Notification */}
        <AnimatePresence>
          {notification && (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="mx-4 my-2 p-3 bg-white dark:bg-[#16181f] border border-blue-500/30 text-slate-900 dark:text-zinc-100 text-xs font-bold rounded-2xl flex items-center gap-2.5 shadow-md shrink-0"
            >
              <CheckCircle2 className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
              <span>{notification.message}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Center Viewport */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {/* TAB 0: MINIMAL STUDENT DIRECTORY */}
          {activeTab === 'roster' && (
            <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3 sm:py-4 space-y-3 sm:space-y-4 [scrollbar-width:thin]">
              <div className="max-w-[1600px] mx-auto w-full space-y-3 sm:space-y-4">
                {/* Compact Toolbar: Scope Pills + Search + Single Add Student */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="order-1">
                    {!isAllBatchesSelected ? (
                      <div className="flex items-center gap-1 p-1 rounded-full bg-slate-100 dark:bg-zinc-800/80">
                        <button
                          type="button"
                          onClick={() => setDirectoryViewScope('batch')}
                          className={`px-3 py-1 rounded-full text-xs font-bold transition border-0 cursor-pointer ${
                            directoryViewScope === 'batch'
                              ? 'bg-white dark:bg-[#16181f] text-[#0b57d0] dark:text-[#a8c7fa] shadow-xs'
                              : 'bg-transparent text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          {currentBatch.title} ({resolvedEnrolledStudentsCount.toLocaleString()})
                        </button>
                        <button
                          type="button"
                          onClick={() => setDirectoryViewScope('all')}
                          className={`px-3 py-1 rounded-full text-xs font-bold transition border-0 cursor-pointer ${
                            directoryViewScope === 'all'
                              ? 'bg-white dark:bg-[#16181f] text-[#0b57d0] dark:text-[#a8c7fa] shadow-xs'
                              : 'bg-transparent text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200'
                          }`}
                        >
                          All Batches ({globalStudentsList.length.toLocaleString()})
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 px-1">
                        All Students ({globalStudentsList.length.toLocaleString()})
                      </span>
                    )}
                  </div>

                  <div className="order-3 sm:order-2 relative w-full sm:w-auto sm:flex-1 sm:max-w-xs sm:ml-auto">
                    <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-zinc-400 pointer-events-none" />
                    <input
                      type="text"
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      placeholder="Search students..."
                      className="w-full h-9.5 pl-9.5 pr-8 rounded-full bg-slate-100/90 dark:bg-zinc-800/80 hover:bg-slate-200/70 dark:hover:bg-zinc-700/70 focus:bg-white dark:focus:bg-[#1e2026] text-xs font-medium text-slate-800 dark:text-zinc-200 placeholder:text-slate-500 dark:placeholder:text-zinc-400 border-0 outline-none focus:ring-2 focus:ring-[#0b57d0]/25 transition"
                    />
                    {rosterSearch && (
                      <button
                        type="button"
                        onClick={() => setRosterSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#f0f4f9] dark:bg-[#1e1f20] hover:bg-[#e1e7f0] dark:hover:bg-[#2a2b2c] flex items-center justify-center text-slate-600 dark:text-zinc-300 border-0 cursor-pointer transition"
                        title="Clear search"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsAddStudentModalOpen(true)}
                    className="order-2 sm:order-3 h-9 px-3.5 sm:px-4 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] text-white text-xs font-bold border-0 cursor-pointer inline-flex items-center gap-1.5 transition active:scale-95 shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Add Student</span>
                  </button>
                </div>

                {/* Pending Device Unlock Requests Banner */}
                {pendingResetRequests.length > 0 && (
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 space-y-3">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center space-x-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <h4 className="text-xs font-bold uppercase tracking-wider">
                          Pending Device Unlock Requests ({pendingResetRequests.length})
                        </h4>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300">
                        Action Required
                      </span>
                    </div>
                    <p className="text-[11px] opacity-80 leading-relaxed">
                      These students have logged in on a new device or cleared cache and requested permission to re-bind their hardware.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 pt-1">
                      {pendingResetRequests.map((req) => (
                        <div
                          key={req.id}
                          className="p-3 rounded-xl bg-white dark:bg-[#16181f] border border-amber-500/20 flex items-center justify-between gap-2 shadow-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-xs font-bold text-slate-800 dark:text-zinc-200 truncate">
                              {req.studentName || req.studentEmail || req.email || req.uid}
                            </p>
                            <p className="text-[10px] text-slate-600 dark:text-zinc-400 truncate">
                              {req.studentEmail || req.email || req.phone || 'Student'}
                            </p>
                            {req.newDeviceLabel && (
                              <p className="text-[10px] font-medium text-slate-700 dark:text-zinc-300 truncate">
                                Device: {req.newDeviceLabel}
                              </p>
                            )}
                            {req.reason && (
                              <p className="text-[10px] text-amber-700 dark:text-amber-300 truncate" title={req.reason}>
                                Reason: {req.reason}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              title="View current bound device details"
                              onClick={() =>
                                handleViewDeviceDetails(
                                  req.uid || req.id,
                                  req.studentName || 'Student',
                                  req.studentEmail || req.email
                                )
                              }
                              className="px-2.5 py-1.5 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 text-[11px] font-semibold border-0 cursor-pointer transition shrink-0"
                            >
                              Device
                            </button>
                            <button
                              type="button"
                              disabled={processingResetId === (req.id || req.uid)}
                              onClick={() => handleApproveDeviceReset(req.uid || req.id, req.studentName || 'Student', req.id)}
                              className="px-3.5 py-1.5 rounded-full bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-[11px] font-bold border-0 cursor-pointer transition shrink-0 active:scale-95 inline-flex items-center gap-1.5"
                            >
                              {processingResetId === (req.id || req.uid) ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                                  <span>Approving...</span>
                                </>
                              ) : (
                                <span>Approve</span>
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Search placeholder kept minimal above; remove duplicate standalone Search Bar */}

                {/* Global Students Cards (Mobile) & Table (Tablet/Desktop) */}
                <div className="rounded-2xl overflow-hidden bg-white dark:bg-[#16181f] border-0 shadow-xs">
                  {/* Mobile Card List */}
                  <div className="sm:hidden divide-y divide-slate-100 dark:divide-zinc-800/60">
                    {filteredGlobalStudents.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-700 dark:text-zinc-300">
                        {globalStudentsList.length === 0 ? 'No registered students found.' : 'No students matching search.'}
                      </div>
                    ) : (
                      filteredGlobalStudents.map((st) => (
                        <div key={st.id} className="p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-zinc-100">
                              {st.name || 'Student'}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                st.hasDeviceLock
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
                              }`}>
                                {st.hasDeviceLock ? '🔒 Locked' : '● Open'}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0">
                                {st.status || 'Active'}
                              </span>
                            </div>
                          </div>
                          <p className="text-xs font-medium text-slate-700 dark:text-zinc-300 truncate">
                            {st.email || st.phone || 'N/A'}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {st.enrolledBatches.length > 0 ? (
                              st.enrolledBatches.map((b) => (
                                <span
                                  key={b.batchId}
                                  className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/50 text-[#0b57d0] dark:text-[#a8c7fa] border border-blue-500/10"
                                >
                                  {b.batchTitle}
                                </span>
                              ))
                            ) : (
                              <span className="text-[10px] text-slate-600 italic">No batches assigned</span>
                            )}
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-xs text-slate-700 dark:text-zinc-300 tabular-nums">
                              Tests Taken: <strong className="text-slate-800 dark:text-zinc-200">{st.attemptCount}</strong>
                            </span>
                            <div className="flex items-center space-x-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedStudentFor360(st)}
                                className="h-8 px-3.5 rounded-full text-xs font-bold text-white bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:text-[#062e6f] dark:hover:bg-[#c2e7ff] border-0 cursor-pointer flex items-center gap-1.5 transition active:scale-95 shadow-xs"
                              >
                                <BarChart2 className="w-3.5 h-3.5" />
                                <span>360° Report</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleViewDeviceDetails(st.id, st.name || 'Student', st.email)}
                                className="h-8 px-3.5 rounded-full text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#f0f4f9] hover:bg-[#e1e7f0] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] border-0 cursor-pointer flex items-center gap-1.5 transition active:scale-95"
                              >
                                <Smartphone className="w-3.5 h-3.5" />
                                <span>Device</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Tablet & Desktop Responsive Table View: Optimized to eliminate horizontal scroll on tablet */}
                  <div className="hidden sm:block overflow-x-auto w-full">
                    <table className="w-full text-left border-collapse table-auto">
                      <thead>
                        <tr className="border-b border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-zinc-900/40 text-[10px] font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">
                          <th className="p-3 pl-4 min-w-[170px] lg:w-1/4">Student & Contact</th>
                          <th className="p-3 min-w-[140px] lg:w-1/4">Enrolled Batches</th>
                          <th className="p-3 min-w-[120px] lg:w-1/6">Tests & Security</th>
                          <th className="p-3 pr-4 text-right min-w-[140px] lg:w-1/3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60 text-xs">
                        {filteredGlobalStudents.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-8 text-center text-slate-700 dark:text-zinc-300">
                              {globalStudentsList.length === 0 ? 'No registered students found.' : 'No students matching search.'}
                            </td>
                          </tr>
                        ) : (
                          filteredGlobalStudents.map((st) => (
                            <tr key={st.id} className="hover:bg-slate-50/60 dark:hover:bg-zinc-900/30 transition">
                              <td className="p-3.5 pl-4 align-top">
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-sm text-slate-900 dark:text-zinc-100">
                                      {st.name || 'Student'}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                      {st.status || 'Active'}
                                    </span>
                                  </div>
                                  <p className="font-medium text-xs text-slate-600 dark:text-zinc-400 select-all truncate max-w-[180px] lg:max-w-xs" title={st.email || st.phone || 'N/A'}>
                                    {st.email || st.phone || 'N/A'}
                                  </p>
                                </div>
                              </td>
                              <td className="p-3.5 align-top">
                                <div className="flex flex-wrap gap-1 max-w-[180px] lg:max-w-xs">
                                  {st.enrolledBatches.length > 0 ? (
                                    st.enrolledBatches.map((b) => (
                                      <span
                                        key={b.batchId}
                                        className="text-[10px] lg:text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/50 text-[#0b57d0] dark:text-[#a8c7fa] border border-blue-500/10 truncate max-w-[130px] lg:max-w-[150px]"
                                        title={b.batchTitle}
                                      >
                                        {b.batchTitle}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-xs text-slate-500 italic">No batches</span>
                                  )}
                                </div>
                              </td>
                              <td className="p-3.5 align-top">
                                <div className="space-y-1">
                                  <div className="font-semibold text-xs text-slate-700 dark:text-zinc-300 tabular-nums">
                                    {st.attemptCount} {st.attemptCount === 1 ? 'attempt' : 'attempts'}
                                  </div>
                                  <div>
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border-0 ${
                                      st.hasDeviceLock
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
                                    }`}>
                                      {st.hasDeviceLock ? '🔒 Locked' : '● Open'}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="p-3.5 pr-4 text-right align-top">
                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    title="View 360° Academic Performance, Past Test History & Video Analytics"
                                    onClick={() => setSelectedStudentFor360(st)}
                                    className="h-8 px-2.5 lg:px-3.5 rounded-full text-xs font-bold text-white bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:text-[#062e6f] dark:hover:bg-[#c2e7ff] border-0 cursor-pointer inline-flex items-center gap-1.5 transition active:scale-95 shadow-xs shrink-0"
                                  >
                                    <BarChart2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>360° Report</span>
                                  </button>
                                  <button
                                    type="button"
                                    title="View Device Details & Reset Lock"
                                    onClick={() => handleViewDeviceDetails(st.id, st.name || 'Student', st.email)}
                                    className="h-8 px-2.5 lg:px-3 rounded-full text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#f0f4f9] hover:bg-[#e1e7f0] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] border-0 cursor-pointer inline-flex items-center gap-1 transition active:scale-95 shrink-0"
                                  >
                                    <Smartphone className="w-3.5 h-3.5 shrink-0" />
                                    <span>Device</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: PLATFORM SECURITY & POLICIES */}
          {activeTab === 'settings' && (
            <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3.5 sm:py-5 space-y-4 sm:space-y-5 [scrollbar-width:thin]">
              <div className="max-w-4xl mx-auto w-full space-y-4 sm:space-y-5">

                {/* Global Guest Mode Institutional Policy */}
                <div className="space-y-2.5 bg-transparent p-1 sm:p-2">
                  <div className="flex items-center gap-2 pb-1.5 border-b border-slate-100 dark:border-zinc-800/80">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <h4 className="text-xs font-bold text-slate-900 dark:text-zinc-100 uppercase tracking-wider">
                      Global Guest Visitor Policy
                    </h4>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-zinc-300">
                    Configure how non-logged-in guest learners access your curriculum courses.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                    {[
                      {
                        mode: 'specific_batches' as const,
                        title: 'Per-Batch Control (Recommended)',
                        desc: 'Each batch admin toggles Guest Mode individually via Batch Settings.',
                      },
                      {
                        mode: 'all_batches' as const,
                        title: 'All Batches Open',
                        desc: 'All published courses are open for free preview across the platform.',
                      },
                      {
                        mode: 'none' as const,
                        title: 'Strictly Enrolled Only',
                        desc: 'Completely disables Guest Mode. Students must be enrolled to view courses.',
                      },
                    ].map((opt) => (
                      <div
                        key={opt.mode}
                        onClick={() => setGlobalGuestAccessMode(opt.mode)}
                        className={`p-3.5 rounded-2xl border cursor-pointer transition-colors flex flex-col justify-between space-y-2 ${
                          globalGuestAccessMode === opt.mode
                            ? 'border-[#0b57d0] bg-[#0b57d0]/10 dark:bg-[#0b57d0]/15'
                            : 'border-slate-100 dark:border-zinc-800/80 bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                              {opt.title}
                            </span>
                            {globalGuestAccessMode === opt.mode && (
                              <Check className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                            )}
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300 mt-1 leading-snug">
                            {opt.desc}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Visual DRM & Offline Storage Encryption Security Center */}
                <div className="space-y-2.5 bg-transparent p-1 sm:p-2">
                  <div className="flex items-center justify-between flex-wrap gap-2 pb-1.5 border-b border-slate-100 dark:border-zinc-800/80">
                    <div className="flex items-center space-x-2">
                      <ShieldAlert className="w-4 h-4 text-amber-500" />
                      <h4 className="text-xs font-bold text-slate-900 dark:text-zinc-100 uppercase tracking-wider">
                        Enterprise Content Protection & DRM Security Center
                      </h4>
                    </div>
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center space-x-1">
                      <span>● Active during Videos & Live Tests</span>
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 dark:text-zinc-300">
                    {APP_BRAND.name} activates these security barriers strictly when a student is watching a video lecture or attempting a live test.
                  </p>

                  <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 bg-transparent rounded-2xl pt-1">
                    {/* Toggle: Visual DRM Screen Shield */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-zinc-800 text-[#1a1b1f] dark:text-[#e3e2e6] flex items-center justify-center shrink-0 border-0">
                          <ShieldCheck className="w-5 h-5 text-indigo-500" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Visual DRM Screen Shield (Snipping Tool & Focus Loss Blackout)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              securitySettings?.enableDrmScreenProtection ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {securitySettings?.enableDrmScreenProtection ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Instantly blacks out canvas whenever Snipping Tool, PrintScreen, screen recorders, or window focus loss occurs.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(securitySettings?.enableDrmScreenProtection)}
                        onChange={handleToggleDrmShield}
                      />
                    </div>

                    {/* Toggle: Add Watermark Over Video */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-zinc-800 text-[#1a1b1f] dark:text-[#e3e2e6] flex items-center justify-center shrink-0 border-0">
                          <Eye className="w-5 h-5 text-blue-500" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Add Watermark Over Video
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              securitySettings?.enableDynamicWatermark !== false ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {securitySettings?.enableDynamicWatermark !== false ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Displays a dynamic drifting watermark (student name, email, UID, session token) over running lecture videos to deter screen recording.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={securitySettings?.enableDynamicWatermark !== false}
                        onChange={handleToggleWatermark}
                      />
                    </div>

                    {/* Toggle: Storage Encryption */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-zinc-800 text-[#1a1b1f] dark:text-[#e3e2e6] flex items-center justify-center shrink-0 border-0">
                          <Lock className="w-5 h-5 text-emerald-500" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Client Offline Storage Encryption (IndexedDB / Cache)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              securitySettings?.enableStorageEncryption !== false ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {securitySettings?.enableStorageEncryption !== false ? 'Encrypted' : 'Standard'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Encrypts question blueprints, study notes, and video tokens before storing in the browser.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={securitySettings?.enableStorageEncryption !== false}
                        onChange={handleToggleEncryption}
                      />
                    </div>

                    {/* Toggle: Test Share Enable Button */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-zinc-800 text-[#1a1b1f] dark:text-[#e3e2e6] flex items-center justify-center shrink-0 border-0">
                          <Share2 className="w-5 h-5 text-blue-500" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Allow Test Sharing (Test Detail Share Button)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              securitySettings?.enableTestShareButton ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {securitySettings?.enableTestShareButton ? 'Enabled' : 'Disabled (Hidden)'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Controls whether the share button is visible on test detail pages. Turn on only if you want students to share test links.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(securitySettings?.enableTestShareButton)}
                        onChange={handleToggleTestShare}
                      />
                    </div>
                  </div>
                </div>

                {/* Dynamic Student Feature & Module Access Control */}
                <div className="space-y-2.5 bg-transparent p-1 sm:p-2">
                  <div className="flex items-center justify-between flex-wrap gap-2 pb-1.5 border-b border-slate-100 dark:border-zinc-800/80">
                    <div className="flex items-center space-x-2">
                      <SlidersHorizontal className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa]" />
                      <h4 className="text-xs font-bold text-slate-900 dark:text-zinc-100 uppercase tracking-wider">
                        Student Feature & Module Access Control
                      </h4>
                    </div>
                    <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-blue-500/15 text-[#0b57d0] dark:text-[#a8c7fa] border border-blue-500/30 flex items-center space-x-1">
                      <span>● Dynamic Cloud Feature Flags</span>
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 dark:text-zinc-300">
                    Control which experimental or in-progress studio modules are visible to student and guest accounts. Master Admin accounts always retain 100% full access to all features regardless of these settings.
                  </p>

                  <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 bg-transparent rounded-2xl pt-1">
                    {/* 1. Test Creator Studio */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-zinc-800 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center shrink-0 border-0">
                          <FileEdit className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Test Creator Studio (Question Authoring & AI Import)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              studentFeatureAccess?.enableTestCreatorStudio ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {studentFeatureAccess?.enableTestCreatorStudio ? 'Live for Students' : 'Admin Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Controls whether students see the Test Creator Studio in navigation drawers and menus.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(studentFeatureAccess?.enableTestCreatorStudio)}
                        onChange={() => {
                          const next = !studentFeatureAccess?.enableTestCreatorStudio;
                          updateStudentFeatureAccess({ enableTestCreatorStudio: next });
                          showNotification(next ? 'Test Creator Studio enabled for students.' : 'Test Creator Studio restricted to Admins.');
                        }}
                      />
                    </div>

                    {/* 2. Custom Test Builder */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0 border-0">
                          <Sparkles className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Custom Test Builder (High-Yield Custom Exams)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              studentFeatureAccess?.enableCustomTestBuilder ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {studentFeatureAccess?.enableCustomTestBuilder ? 'Live for Students' : 'Admin Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Controls student access to generate custom tests from question banks and mistake history.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(studentFeatureAccess?.enableCustomTestBuilder)}
                        onChange={() => {
                          const next = !studentFeatureAccess?.enableCustomTestBuilder;
                          updateStudentFeatureAccess({ enableCustomTestBuilder: next });
                          showNotification(next ? 'Custom Test Builder enabled for students.' : 'Custom Test Builder restricted to Admins.');
                        }}
                      />
                    </div>

                    {/* 3. OMR & Print Studio */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border-0">
                          <Printer className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              OMR & Print Studio (Offline Paper & Optical Grading)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              studentFeatureAccess?.enableOmrPrintStudio ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {studentFeatureAccess?.enableOmrPrintStudio ? 'Live for Students' : 'Admin Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Controls whether students can open the OMR Print Studio and bulk question paper printer.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(studentFeatureAccess?.enableOmrPrintStudio)}
                        onChange={() => {
                          const next = !studentFeatureAccess?.enableOmrPrintStudio;
                          updateStudentFeatureAccess({ enableOmrPrintStudio: next });
                          showNotification(next ? 'OMR & Print Studio enabled for students.' : 'OMR & Print Studio restricted to Admins.');
                        }}
                      />
                    </div>

                    {/* 4. Notes Studio */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 border-0">
                          <BookOpen className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Notes Studio (Interactive HTML Notes & Repository)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              studentFeatureAccess?.enableNotesStudio ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {studentFeatureAccess?.enableNotesStudio ? 'Live for Students' : 'Admin Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Controls student access to Notes Studio from the navigation drawer and the top Notes button on Test Results.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(studentFeatureAccess?.enableNotesStudio)}
                        onChange={() => {
                          const next = !studentFeatureAccess?.enableNotesStudio;
                          updateStudentFeatureAccess({ enableNotesStudio: next });
                          showNotification(next ? 'Notes Studio enabled for students.' : 'Notes Studio restricted to Admins.');
                        }}
                      />
                    </div>

                    {/* 5. Theta AI Chatbot */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 border-0">
                          <Bot className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Theta AI (Multimodal Mathematical Assistant)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              studentFeatureAccess?.enableThetaAiChatbot ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {studentFeatureAccess?.enableThetaAiChatbot ? 'Live for Students' : 'Admin Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Controls the Theta AI chatbot button in the top navigation header and drawer.
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(studentFeatureAccess?.enableThetaAiChatbot)}
                        onChange={() => {
                          const next = !studentFeatureAccess?.enableThetaAiChatbot;
                          updateStudentFeatureAccess({ enableThetaAiChatbot: next });
                          showNotification(next ? 'Theta AI enabled for students.' : 'Theta AI restricted to Admins.');
                        }}
                      />
                    </div>

                    {/* 6. Allow Print & Download in Notes Viewer (PDF / Images) */}
                    <div className="flex items-center justify-between gap-4 p-3 sm:p-3.5 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                      <div className="flex items-center gap-3 flex-1 min-w-0 pr-2">
                        <div className="w-10 h-10 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border-0">
                          <Download className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center space-x-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 truncate">
                              Print &amp; Download in Notes Viewer (PDF / Images)
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              studentFeatureAccess?.allowFilesToBeDownloadedInNotesViaPdfOrImages ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-100 dark:bg-zinc-800 text-slate-700'
                            }`}>
                              {studentFeatureAccess?.allowFilesToBeDownloadedInNotesViaPdfOrImages ? 'Allowed for Students' : 'Admin Only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                            Allows students to print or download PDF notes and images inside the viewer (Masters always have access).
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={Boolean(studentFeatureAccess?.allowFilesToBeDownloadedInNotesViaPdfOrImages)}
                        onChange={() => {
                          const next = !studentFeatureAccess?.allowFilesToBeDownloadedInNotesViaPdfOrImages;
                          updateStudentFeatureAccess({ allowFilesToBeDownloadedInNotesViaPdfOrImages: next });
                          showNotification(
                            next
                              ? 'Notes Print & Download enabled for students.'
                              : 'Notes Print & Download restricted to Admins.'
                          );
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 1: ADAPTIVE REMEDIAL ENGINE */}
          {activeTab === 'remedial' && (
            <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3.5 sm:py-5 space-y-4 sm:space-y-5 [scrollbar-width:thin]">
              <div className="max-w-[1600px] mx-auto w-full space-y-4 sm:space-y-5">
            {/* Top Responsive Grid: Configuration (Left: Tests & Categories | Right: Dispatch Settings) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 items-start">
              
              {/* Left Column (8 cols on desktop): Step 1 & Step 2 */}
              <div className="xl:col-span-8 space-y-4 sm:space-y-5">
                
                {/* Step 1: Source Tests Selection */}
                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
                  <div className="flex items-center justify-between flex-wrap gap-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-full bg-[#0b57d0] text-white font-bold text-xs flex items-center justify-center shadow-xs">
                        1
                      </span>
                      <h2 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                        Select Source Mock Tests
                      </h2>
                    </div>
                    
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSelectFirstThree}
                        disabled={activeBatchScopedTests.length === 0}
                        className={`h-8 px-3.5 rounded-full text-xs font-semibold border-0 cursor-pointer active:scale-95 transition-[transform,opacity,background-color,color] outline-none disabled:opacity-40 ${
                          activeBatchScopedTests.length > 0 &&
                          selectedSourceTestIds.length === Math.min(3, activeBatchScopedTests.length) &&
                          activeBatchScopedTests.slice(0, 3).every((t) => selectedSourceTestIds.includes(t.id))
                            ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                            : 'bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3]'
                        }`}
                      >
                        Select First 3
                      </button>
                      <button
                        type="button"
                        onClick={handleSelectAll}
                        disabled={activeBatchScopedTests.length === 0}
                        className={`h-8 px-3.5 rounded-full text-xs font-semibold border-0 cursor-pointer active:scale-95 transition-[transform,opacity,background-color,color] outline-none disabled:opacity-40 ${
                          selectedSourceTestIds.length === activeBatchScopedTests.length && activeBatchScopedTests.length > 0
                            ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                            : 'bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3]'
                        }`}
                      >
                        All ({activeBatchScopedTests.length})
                      </button>
                      {selectedSourceTestIds.length > 0 && (
                        <button
                          type="button"
                          onClick={handleClearSelection}
                          className="h-8 px-3.5 rounded-full text-xs font-semibold bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 border-0 cursor-pointer active:scale-95 transition-[transform,opacity,background-color,color] outline-none"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Search Bar for Remedial Source Tests */}
                  {activeBatchScopedTests.length > 0 && (
                    <div className="relative w-full">
                      <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-zinc-400 pointer-events-none" />
                      <input
                        id="remedial-test-search-input"
                        type="text"
                        value={remedialTestSearch}
                        onChange={(e) => setRemedialTestSearch(e.target.value)}
                        placeholder="Search tests by title or topic..."
                        className="w-full h-9.5 pl-9.5 pr-8 rounded-full bg-[#f0f4f9] dark:bg-[#141619] hover:bg-slate-200/70 dark:hover:bg-zinc-800/80 focus:bg-white dark:focus:bg-[#16181f] text-xs font-medium text-slate-800 dark:text-zinc-200 placeholder:text-slate-500 dark:placeholder:text-zinc-400 border-0 outline-none focus:ring-2 focus:ring-[#0b57d0]/25 transition"
                      />
                      {remedialTestSearch && (
                        <button
                          type="button"
                          onClick={() => setRemedialTestSearch('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white/80 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 flex items-center justify-center text-slate-600 dark:text-zinc-300 border-0 cursor-pointer transition"
                          title="Clear test search"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* Source Tests Multi-Select Grid: 2 columns on tablet (md:grid-cols-2) */}
                  {activeBatchScopedTests.length === 0 ? (
                    <div className="p-6 text-center rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] space-y-2">
                      <p className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                        No tests linked to &quot;{currentBatch.title}&quot; yet.
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400">
                        Publish tests to this batch in &quot;Publish to Students&quot;, or switch Active Batch Context to &quot;All Batches (Global View)&quot;.
                      </p>
                    </div>
                  ) : filteredRemedialSourceTests.length === 0 ? (
                    <div className="p-5 text-center rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] space-y-1.5">
                      <p className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                        No tests matching &quot;{remedialTestSearch.trim()}&quot;
                      </p>
                      <button
                        type="button"
                        onClick={() => setRemedialTestSearch('')}
                        className="text-[11px] font-semibold text-[#0b57d0] dark:text-[#a8c7fa] hover:underline bg-transparent border-0 cursor-pointer"
                      >
                        Clear search
                      </button>
                    </div>
                  ) : (
                  <div id="remedial-source-tests-grid" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-2 gap-2.5 sm:gap-3 pt-1 max-h-[460px] overflow-y-auto pr-1 [scrollbar-width:thin]">
                    {filteredRemedialSourceTests.map((test) => {
                      const isSelected = selectedSourceTestIds.includes(test.id);
                      const hydrated = hydratedTestsMap[test.id];
                      const qCount = hydrated?.questions?.length || test.questions?.length || (test as any).questionCount || 50;

                      return (
                        <div
                          key={test.id}
                          onClick={() => toggleSourceTest(test.id)}
                          className={`p-3.5 rounded-[20px] transition-[transform,opacity,background-color,color] duration-150 cursor-pointer flex items-center justify-between gap-3 select-none active:scale-[0.99] border-0 ${
                            isSelected
                              ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] shadow-[0_2px_6px_rgba(11,87,208,0.25)] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                              : 'bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3] ring-1 ring-inset ring-transparent'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold truncate">
                              {test.title}
                            </p>
                            <p className={`text-[11px] font-medium tabular-nums mt-0.5 ${isSelected ? 'text-[#041e49]/70 dark:text-[#c2e7ff]/70' : 'text-slate-700 dark:text-zinc-300'}`}>
                              {qCount} Qs • {getTestDurationMinutes(test)}m
                            </p>
                          </div>

                          <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border-0 transition-[transform,opacity,background-color,color] ${
                            isSelected
                              ? 'bg-[#0b57d0] text-white shadow-xs'
                              : 'bg-white dark:bg-[#25282f] text-transparent'
                          }`}>
                            {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  )}
                </div>

                {/* Step 2: Target Weakness Categories */}
                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
                  <div className="flex items-center justify-between gap-2.5 flex-wrap">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-full bg-[#0b57d0] text-white font-bold text-xs flex items-center justify-center shadow-xs">
                        2
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                          Target Weakness Categories
                        </h3>
                        <p className="text-[11px] text-slate-700 dark:text-zinc-300 mt-0.5">
                          Extracted from each student's 1st-ever attempts with zero duplicate questions.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(() => {
                        const isAllErrorsAndMarked = selectedCategories.length === 3 && ['wrong', 'unattempted', 'marked'].every((c) => selectedCategories.includes(c as any));
                        const isWrongOnly = selectedCategories.length === 1 && selectedCategories.includes('wrong');
                        const isSkippedOnly = selectedCategories.length === 1 && selectedCategories.includes('unattempted');
                        const isMarkedOnly = selectedCategories.length === 1 && selectedCategories.includes('marked');
                        const isUnmarkedOnly = selectedCategories.length === 1 && selectedCategories.includes('unmarked');
                        const isAllFour = selectedCategories.length === 4;

                        return (
                          <>
                            <button
                              type="button"
                              onClick={handleSelectAllCategories}
                              className={`h-7 px-3 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                                isAllErrorsAndMarked
                                  ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                                  : 'text-[#0b57d0] dark:text-[#a8c7fa] bg-[#d3e3fd]/60 dark:bg-[#004a77]/40 hover:bg-[#d3e3fd]'
                              }`}
                            >
                              All (Errors + Marked)
                            </button>
                            <button
                              type="button"
                              onClick={handleSelectWrongOnly}
                              className={`h-7 px-2.5 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                                isWrongOnly
                                  ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                                  : 'text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a]'
                              }`}
                            >
                              Wrong
                            </button>
                            <button
                              type="button"
                              onClick={handleSelectUnattemptedOnly}
                              className={`h-7 px-2.5 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                                isSkippedOnly
                                  ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                                  : 'text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a]'
                              }`}
                            >
                              Skipped
                            </button>
                            <button
                              type="button"
                              onClick={handleSelectMarkedOnly}
                              className={`h-7 px-2.5 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                                isMarkedOnly
                                  ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                                  : 'text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a]'
                              }`}
                            >
                              Marked
                            </button>
                            <button
                              type="button"
                              onClick={handleSelectUnmarkedOnly}
                              className={`h-7 px-2.5 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                                isUnmarkedOnly
                                  ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                                  : 'text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a]'
                              }`}
                            >
                              Unmarked
                            </button>
                            <button
                              type="button"
                              onClick={handleSelectAllFourCategories}
                              className={`h-7 px-3 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                                isAllFour
                                  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200 ring-2 ring-inset ring-emerald-600 dark:ring-emerald-400'
                                  : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100'
                              }`}
                            >
                              All 4
                            </button>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Categories Grid: 2 columns on tablet (md:grid-cols-2) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                    {[
                      {
                        id: 'wrong' as const,
                        title: 'Incorrect',
                        desc: 'Strictly questions attempted and answered incorrectly.',
                        badge: 'Attempted & Wrong',
                      },
                      {
                        id: 'unattempted' as const,
                        title: 'Unattempted',
                        desc: 'Strictly questions skipped across source tests.',
                        badge: 'Skipped / Left Blank',
                      },
                      {
                        id: 'marked' as const,
                        title: 'Marked',
                        desc: 'Questions flagged for review by the student.',
                        badge: 'Flagged for Review',
                      },
                      {
                        id: 'unmarked' as const,
                        title: 'Unmarked',
                        desc: 'Questions not flagged for review by the student.',
                        badge: 'Not Flagged',
                      },
                    ].map((cat) => {
                      const isSelected = selectedCategories.includes(cat.id);
                      return (
                        <div
                          key={cat.id}
                          onClick={() => toggleCategory(cat.id)}
                          className={`p-3.5 rounded-[20px] transition-[transform,opacity,background-color,color] duration-150 cursor-pointer flex items-center justify-between gap-3 select-none active:scale-[0.99] border-0 ${
                            isSelected
                              ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] shadow-[0_2px_6px_rgba(11,87,208,0.25)] ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                              : 'bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3] ring-1 ring-inset ring-transparent'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border-0 transition-[transform,opacity,background-color,color] ${
                              isSelected 
                                ? 'bg-[#0b57d0] text-white shadow-xs' 
                                : 'bg-white dark:bg-[#25282f] text-transparent'
                            }`}>
                              {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="text-xs font-bold">{cat.title}</p>
                                <span className={`text-[10px] px-2 py-0.2 rounded-full font-normal border-0 ${
                                  isSelected 
                                    ? 'bg-[#0b57d0]/15 dark:bg-[#a8c7fa]/20 text-[#041e49] dark:text-[#c2e7ff]' 
                                    : 'bg-white/80 dark:bg-[#25282f] text-slate-700 dark:text-zinc-300'
                                }`}>
                                  {cat.badge}
                                </span>
                              </div>
                              <p className={`text-[11px] mt-0.5 line-clamp-1 ${
                                isSelected 
                                  ? 'text-[#041e49]/80 dark:text-[#c2e7ff]/80' 
                                  : 'text-slate-700 dark:text-zinc-300'
                              }`}>
                                {cat.desc}
                              </p>
                            </div>
                          </div>
                          {isSelected && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-[#0b57d0] text-white shrink-0 shadow-xs border-0">
                              ACTIVE
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="p-3 rounded-[20px] bg-[#d3e3fd]/40 dark:bg-[#004a77]/30 border-0 text-[11.5px] text-[#041e49] dark:text-[#c2e7ff] flex items-center gap-2.5">
                    <Info className="w-4 h-4 shrink-0 text-[#0b57d0] dark:text-[#a8c7fa]" />
                    <span>
                      Active filter: <strong>{selectedCategories.map((c) => c.toUpperCase()).join(' + ')}</strong> ({totalPointersInCohort} questions across cohort)
                    </span>
                  </div>
                </div>

              </div>

              {/* Right Column (4 cols on desktop): Sticky Step 3 Practice Settings & Live Dispatch */}
              <div className="xl:col-span-4 xl:sticky xl:top-4 space-y-4 sm:space-y-5">
                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-4">
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 h-7 rounded-full bg-[#0b57d0] text-white font-bold text-xs flex items-center justify-center shadow-xs">
                      3
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                        Assigned Practice Settings
                      </h3>
                      <p className="text-[11px] text-slate-700 dark:text-zinc-300 mt-0.5">
                        Configure title, timer, and launch instant dispatch.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    <div>
                      <label className="text-xs font-bold text-[#444746] dark:text-[#c4c7c5] block mb-1.5">
                        Practice Title for Students
                      </label>
                      <input
                        type="text"
                        value={customTitle}
                        onChange={(e) => setCustomTitle(e.target.value)}
                        placeholder="e.g. Targeted Practice Set"
                        className="w-full px-4 py-2.5 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] focus:outline-none focus:ring-2 focus:ring-[#0b57d0] font-medium"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-[#444746] dark:text-[#c4c7c5]">
                          Time Limit
                        </label>
                        <span className="text-[11px] tabular-nums text-slate-700 dark:text-zinc-300">
                          {timeLimitMinutes} minutes
                        </span>
                      </div>

                      {/* Quick Duration Pills */}
                      <div className="flex items-center gap-1.5 flex-wrap mb-2">
                        {[15, 30, 45, 60, 90].map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => setTimeLimitMinutes(mins)}
                            className={`px-3 py-1 rounded-full text-[11px] font-semibold transition-[transform,opacity,background-color,color] cursor-pointer border-0 outline-none ${
                              timeLimitMinutes === mins
                                ? 'bg-[#0b57d0] text-white shadow-xs ring-2 ring-offset-1 ring-[#0b57d0] dark:ring-offset-[#1e2024] dark:ring-[#a8c7fa]'
                                : 'bg-[#e2e7ef] dark:bg-[#141619] text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a]'
                            }`}
                          >
                            {mins}m
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={5}
                          max={180}
                          value={timeLimitMinutes}
                          onChange={(e) => setTimeLimitMinutes(Number(e.target.value))}
                          className="w-28 px-3.5 py-1.5 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] focus:outline-none focus:ring-2 focus:ring-[#0b57d0] font-bold tabular-nums"
                        />
                        <span className="text-[11px] text-slate-700 dark:text-zinc-300">
                          min (~2 min/Q suggested)
                        </span>
                      </div>
                    </div>

                    {/* Dynamic Math Mode Toggle */}
                    <div className="p-3 rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] border-0 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          isDynamicMode 
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' 
                            : 'bg-slate-200 dark:bg-zinc-800 text-slate-500'
                        }`}>
                          <Zap className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                              Dynamic Math Mode
                            </span>
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                              isDynamicMode 
                                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400' 
                                : 'bg-slate-200 dark:bg-zinc-800 text-slate-500'
                            }`}>
                              {isDynamicMode ? 'ON' : 'OFF'}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-700 dark:text-zinc-300 truncate">
                            Randomize question numbers locally per student
                          </p>
                        </div>
                      </div>
                      <M3Switch
                        checked={isDynamicMode}
                        onChange={setIsDynamicMode}
                        aria-label="Toggle Dynamic Math Mode"
                      />
                    </div>
                  </div>

                  {/* Cohort Summary Box */}
                  <div className="p-3.5 rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] border-0 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-zinc-300">Source Tests:</span>
                      <span className="font-bold tabular-nums text-[#1f1f1f] dark:text-[#e3e3e3]">
                        {selectedSourceTests.length} selected
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-zinc-300">Cohort Impact:</span>
                      <span className="font-bold tabular-nums text-[#0b57d0] dark:text-[#a8c7fa]">
                        {cohortPreview.length} student(s) • {totalPointersInCohort} Qs
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-zinc-300">Storage Footprint:</span>
                      <span className="font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        &lt;0.5 KB / student
                      </span>
                    </div>
                  </div>

                  {/* Dispatch Action */}
                  <button
                    onClick={handleDispatchRemedial}
                    disabled={isDispatching || selectedSourceTests.length === 0 || cohortPreview.length === 0}
                    className="w-full h-11 px-4 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] text-white font-bold text-xs sm:text-sm tracking-wide border-0 shadow-[0_2px_6px_rgba(11,87,208,0.25)] active:scale-[0.98] transition-[transform,opacity,background-color,color] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed select-none"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      {isDispatching
                        ? 'Dispatching Practice Sets...'
                        : cohortPreview.length === 0
                        ? 'No Student Attempts in Cohort'
                        : `Dispatch to ${cohortPreview.length} Student(s)`}
                    </span>
                  </button>
                </div>
              </div>

            </div>

            {/* Step 4: Live Cohort Breakdown */}
            <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
              <div className="flex items-center justify-between flex-wrap gap-2.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="w-7 h-7 rounded-full bg-[#0b57d0] text-white font-bold text-xs flex items-center justify-center shadow-xs">
                    4
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                      Cohort Error Extraction Preview
                    </h3>
                    <p className="text-[11px] text-slate-700 dark:text-zinc-300 mt-0.5">
                      1st-ever attempt diagnostics per student for target weakness questions.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-0">
                    1st Attempt Diagnostics
                  </span>
                  <span className="text-xs text-slate-700 dark:text-zinc-300 tabular-nums">
                    {cohortPreview.length} Student Record(s)
                  </span>
                </div>
              </div>

              {cohortPreview.length === 0 ? (
                <div className="p-8 text-center rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] border-0 space-y-2">
                  <p className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                    No student attempts found for the selected test(s) yet.
                  </p>
                  <p className="text-[11.5px] text-slate-700 dark:text-zinc-300 max-w-md mx-auto">
                    When students attempt any of the selected source tests, their names, IDs, and targeted weakness questions from their 1st-ever attempts will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-[20px] bg-[#f0f4f9]/50 dark:bg-[#141619]/50 border-0">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#f0f4f9] dark:bg-[#141619] text-[#444746] dark:text-[#c4c7c5] font-bold uppercase text-[10px] tracking-wider border-0">
                        <th className="py-3 px-3.5">Student Name</th>
                        <th className="py-3 px-3.5">Student ID / Email</th>
                        <th className="py-3 px-3.5">1st Attempt Evaluated</th>
                        <th className="py-3 px-3.5">Targeted Questions (1st Attempt)</th>
                        <th className="py-3 px-3.5 text-right">Data Overhead</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e9eef6] dark:divide-[#202329] font-medium">
                      {cohortPreview.map((s, idx) => (
                        <tr key={s.studentId + idx} className="hover:bg-white/60 dark:hover:bg-[#1e2024]/60 transition-colors">
                          <td className="py-3 px-3.5 font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                            {s.studentName}
                            {s.studentId === currentUserId && (
                              <span className="ml-2 px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] border-0">
                                YOU
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3.5 font-medium tabular-nums text-[11px] text-slate-700 dark:text-zinc-300 truncate max-w-[160px]">
                            {s.studentEmail || s.studentId}
                          </td>
                          <td className="py-3 px-3.5 text-slate-700 dark:text-[#c4c7c5]">
                            {s.attemptCount} attempt(s)
                          </td>
                          <td className="py-3 px-3.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] border-0">
                                {s.matchingQuestionsCount} Qs
                              </span>
                              {s.matchingQuestionsCount === 0 && (
                                <span className="text-[10px] text-slate-700 dark:text-zinc-300 font-normal">
                                  (No questions matching filter)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3.5 text-right font-medium tabular-nums text-[11px] text-emerald-600 dark:text-emerald-400">
                            ~{(s.matchingQuestionsCount * 0.03).toFixed(2)} KB
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Step 5: Dispatched Practice Ledger */}
            <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
              {/* Header with Assigned/Unassigned Options */}
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                    <FileCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center gap-2">
                      <span>Dispatched Practice Ledger</span>
                      <span className="text-xs font-semibold tabular-nums text-slate-700 dark:text-zinc-300">
                        ({filteredDispatchLedger.length}/{workspaceDispatchLedger.length})
                      </span>
                    </h3>
                    <p className="text-[11px] text-slate-700 dark:text-zinc-300 mt-0.5">
                      {isAllBatchesSelected
                        ? 'Showing dispatches across all batches. Syncs deletions and revokes across Master devices.'
                        : `Filtered to "${currentBatch.title}". Toggle assignment or revoke access.`}
                    </p>
                  </div>
                </div>

                {/* Assigned / Unassigned Filter Options & Actions */}
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => syncRemedialLedgerWithCloud(true)}
                    disabled={isSyncingLedger}
                    className="h-8 px-3 rounded-full text-xs font-semibold bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center gap-1.5 transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none disabled:opacity-50"
                    title="Sync dispatches & deletions across Master devices"
                  >
                    <RotateCw className={`w-3.5 h-3.5 ${isSyncingLedger ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">{isSyncingLedger ? 'Syncing...' : 'Sync'}</span>
                  </button>

                  <div className="flex items-center p-1 rounded-full bg-[#e2e7ef] dark:bg-[#141619] text-[11px] font-bold border-0">
                    <button
                      type="button"
                      onClick={() => setLedgerFilter('all')}
                      className={`px-3 py-1 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer border-0 outline-none ${
                        ledgerFilter === 'all'
                          ? 'bg-white dark:bg-[#1e2024] text-[#1f1f1f] dark:text-[#e3e3e3] shadow-xs'
                          : 'text-slate-700 dark:text-zinc-300 hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3]'
                      }`}
                    >
                      All ({workspaceDispatchLedger.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setLedgerFilter('assigned')}
                      className={`px-3 py-1 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer border-0 outline-none ${
                        ledgerFilter === 'assigned'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-700 dark:text-zinc-300 hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3]'
                      }`}
                    >
                      Assigned ({assignedCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setLedgerFilter('unassigned')}
                      className={`px-3 py-1 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer border-0 outline-none ${
                        ledgerFilter === 'unassigned'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-700 dark:text-zinc-300 hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3]'
                      }`}
                    >
                      Unassigned ({unassignedCount})
                    </button>
                  </div>

                  {assignedCount > 0 && (
                    <button
                      type="button"
                      onClick={handleUnassignAllRemedial}
                      className="h-8 px-3.5 rounded-full text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 transition-colors cursor-pointer active:scale-95 border-0 outline-none"
                      title="Unassign all currently assigned tests from students"
                    >
                      Unassign All
                    </button>
                  )}

                  {workspaceDispatchLedger.length > 0 && (
                    <button
                      type="button"
                      onClick={openDeleteModalForBulk}
                      className="h-8 px-3.5 rounded-full text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 transition-colors cursor-pointer flex items-center gap-1.5 active:scale-95 border-0 outline-none"
                      title="Delete all practice tests in active scope"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete All</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                {workspaceDispatchLedger.length === 0 ? (
                  <div className="p-8 text-center rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] border-0 space-y-1.5">
                    <p className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                      No custom practice sets dispatched yet.
                    </p>
                    <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                      When you dispatch a remedial practice set, it will appear here in real time.
                    </p>
                  </div>
                ) : filteredDispatchLedger.length === 0 ? (
                  <div className="p-8 text-center rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] border-0">
                    <p className="text-xs text-slate-700 dark:text-zinc-300">
                      No practice tests found matching "{ledgerFilter}".
                    </p>
                  </div>
                ) : (
                  filteredDispatchLedger.map((d) => (
                    <div
                      key={d.id}
                      className={`p-3.5 sm:p-4 rounded-[20px] border-0 transition-[transform,opacity,background-color,color] flex items-center justify-between flex-wrap gap-3 text-xs ${
                        d.isUnassigned
                          ? 'bg-[#f0f4f9]/60 dark:bg-[#141619]/40 opacity-75'
                          : 'bg-[#f0f4f9] dark:bg-[#141619] hover:bg-[#e9eef6] dark:hover:bg-[#202329]'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">{d.title}</span>
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-white dark:bg-[#1e2024] text-slate-700 dark:text-zinc-300 border-0">
                            {d.filterType}
                          </span>
                          {d.isDynamic && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center gap-1 border-0">
                              <Zap className="w-2.5 h-2.5" />
                              Dynamic
                            </span>
                          )}
                          {d.isUnassigned && (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-400 border-0">
                              Revoked
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-700 dark:text-zinc-300">
                          {d.isSharedDirective ? (
                            <>
                              <span className="font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">Shared Directive</span> ({d.targetStudentIds?.length || 1} learner{(d.targetStudentIds?.length || 1) === 1 ? '' : 's'}) • Local per-student extraction (1 cloud write) • {new Date(d.createdAt).toLocaleDateString()}
                            </>
                          ) : (
                            <>
                              Student: <span className="font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">{d.studentName}</span> ({d.studentId}) • {d.totalQuestions} Questions • {new Date(d.createdAt).toLocaleDateString()}
                            </>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {d.isCompleted && (
                          <span className="px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] flex items-center gap-1 border-0">
                            <CheckCircle2 className="w-3 h-3" />
                            Done ({d.completedPercentage || 0}%)
                          </span>
                        )}

                        {/* Interactive Assigned to Unassigned button */}
                        <button
                          type="button"
                          onClick={() => handleToggleAssignRemedial(d)}
                          className={`h-8 px-3.5 rounded-full text-xs font-semibold transition-[transform,opacity,background-color,color] flex items-center gap-1.5 cursor-pointer active:scale-95 group border-0 outline-none ${
                            !d.isUnassigned
                              ? 'bg-emerald-50 hover:bg-rose-50 text-emerald-700 hover:text-rose-700 dark:bg-emerald-950/40 dark:hover:bg-rose-950/40 dark:text-emerald-300 dark:hover:text-rose-300'
                              : 'bg-amber-50 hover:bg-emerald-50 text-amber-700 hover:text-emerald-700 dark:bg-amber-950/40 dark:hover:bg-emerald-950/40 dark:text-amber-300 dark:hover:text-emerald-300'
                          }`}
                          title={!d.isUnassigned ? 'Click to unassign (revoke) test from student' : 'Click to assign test back to student'}
                        >
                          {!d.isUnassigned ? (
                            <>
                              <span className="w-2 h-2 rounded-full bg-emerald-500 group-hover:bg-rose-500 transition-colors" />
                              <span className="group-hover:hidden">Assigned</span>
                              <span className="hidden group-hover:inline text-[11px] font-bold text-rose-600 dark:text-rose-400">Click to Unassign</span>
                            </>
                          ) : (
                            <>
                              <span className="w-2 h-2 rounded-full bg-amber-500 group-hover:bg-emerald-500 transition-colors" />
                              <span className="group-hover:hidden">Unassigned</span>
                              <span className="hidden group-hover:inline text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Click to Assign</span>
                            </>
                          )}
                        </button>

                        {/* Delete Button */}
                        <button
                          type="button"
                          onClick={() => openDeleteModalForTest(d)}
                          className="h-8 px-3 rounded-full text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 bg-rose-50 dark:bg-rose-950/40 transition-[transform,opacity,background-color,color] flex items-center gap-1 cursor-pointer active:scale-95 border-0 outline-none"
                          title="Delete this practice test"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Delete</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

        {/* ============================================================ */}
        {/* TAB 2: PER-TEST PERFORMANCE ANALYTICS                        */}
        {/* ============================================================ */}
        {activeTab === 'analytics' && (
          <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3.5 sm:py-5 space-y-4 sm:space-y-5 [scrollbar-width:thin]">
            <div className="max-w-[1600px] mx-auto w-full space-y-4 sm:space-y-5">
            {/* Top: Test Selector Dropdown */}
            <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/15 flex items-center justify-center text-[#0b57d0] dark:text-[#a8c7fa]">
                    <BarChart3 className="w-4 h-4" />
                  </div>
                  <h2 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                    Select Test
                  </h2>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={handleRefreshAnalyticsCohort}
                    disabled={isRefreshingCohort || isLoadingCohort}
                    className="h-8 px-3.5 rounded-full text-xs font-semibold bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] flex items-center gap-1.5 transition-[transform,opacity,background-color,color] cursor-pointer disabled:opacity-50 active:scale-95 border-0 outline-none"
                    title="Fetch latest student attempt records for this test from cloud (Strictly 1 Read)"
                  >
                    <RotateCw className={`w-3.5 h-3.5 ${isRefreshingCohort || isLoadingCohort ? 'animate-spin' : ''}`} />
                    <span>{isRefreshingCohort || isLoadingCohort ? 'Refreshing...' : 'Refresh Attempts'}</span>
                  </button>

                  {isFeatureEnabled('MASTER_SHEETS_EXPORT') && (
                    <button
                      onClick={() => handleExportToGoogleSheets(false)}
                      disabled={isExportingSheets || !testCohortAnalytics || filteredStudentRows.length === 0}
                      className="h-8 px-3.5 rounded-full text-xs font-semibold bg-[#e6f4ea] dark:bg-[#137333]/25 hover:bg-[#ceead6] dark:hover:bg-[#137333]/40 text-[#137333] dark:text-[#81c995] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none"
                      title={
                        linkedSheetRecord
                          ? 'Update your linked Google Sheet in place (Elevate Studio > Test Reports)'
                          : 'Export formatted test cohort report to Google Sheets (Elevate Studio > Test Reports)'
                      }
                    >
                      {isExportingSheets ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isExportingSheets
                          ? 'Syncing...'
                          : linkedSheetRecord
                          ? 'Sync Sheet'
                          : 'Google Sheets'}
                      </span>
                    </button>
                  )}
                  {isFeatureEnabled('MASTER_APPS_SCRIPT_BRIDGE') && (
                    <button
                      onClick={handlePushToAppsScriptBridge}
                      disabled={isSyncingAppsScript || !testCohortAnalytics || filteredStudentRows.length === 0}
                      className="h-8 px-3.5 rounded-full text-xs font-semibold bg-[#f3e8fd] dark:bg-[#6b21a8]/25 hover:bg-[#e9d5ff] dark:hover:bg-[#6b21a8]/40 text-[#6b21a8] dark:text-[#d8b4fe] disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none"
                      title="Encrypted HMAC-SHA256 sync via Cloudflare Worker to your private Google Apps Script"
                    >
                      {isSyncingAppsScript ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      )}
                      <span>{isSyncingAppsScript ? 'Pushing...' : 'Apps Script'}</span>
                    </button>
                  )}
                  <button
                    onClick={handleExportCsv}
                    className="h-8 px-3.5 rounded-full text-xs font-semibold bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center gap-1.5 transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                </div>
              </div>

              {(exportedSheetResult || sheetsExportError || appsScriptMessage || appsScriptError) && (
                <div className="mb-4 space-y-2">
                  {(exportedSheetResult || sheetsExportError) && (
                    <div
                      className={`rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                        sheetsExportError
                          ? 'bg-[#fce8e6] dark:bg-[#3c1917] text-[#b3261e] dark:text-[#f28b82]'
                          : 'bg-[#e6f4ea] dark:bg-[#13291b] text-[#137333] dark:text-[#81c995]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileSpreadsheet className="w-4 h-4 shrink-0" />
                        {sheetsExportError ? (
                          <span className="font-medium break-words">{sheetsExportError}</span>
                        ) : (
                          <span className="font-medium truncate">
                            {exportedSheetResult?.updatedExisting
                              ? 'Updated linked Google Sheet'
                              : exportedSheetResult?.recreatedAfterMissing
                              ? 'Recreated missing linked Google Sheet'
                              : 'Exported & linked Google Sheet'}{' '}
                            (<strong>{exportedSheetResult?.exportedStudentsCount}</strong> rows) in{' '}
                            <span className="font-semibold">Elevate Studio &gt; Test Reports</span>
                            {exportedSheetResult?.usedCsvFallback ? ' (via Drive Spreadsheet conversion)' : ''}.
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {exportedSheetResult && (
                          <>
                            <a
                              href={exportedSheetResult.spreadsheetUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#137333] hover:bg-[#0f5c28] text-white font-semibold transition-colors"
                            >
                              <span>Open Google Sheet</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                            {isFeatureEnabled('MASTER_SHEETS_LINKED_SYNC') && (
                              <button
                                type="button"
                                onClick={() => handleExportToGoogleSheets(true)}
                                disabled={isExportingSheets}
                                className="px-2.5 py-1 rounded-full bg-white/80 dark:bg-black/25 hover:bg-white dark:hover:bg-black/40 font-semibold transition-colors cursor-pointer border-0 text-current"
                              >
                                Save New Copy
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setExportedSheetResult(null);
                            setSheetsExportError(null);
                          }}
                          className="px-2 py-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 font-semibold transition-colors cursor-pointer border-0 bg-transparent text-current"
                          aria-label="Dismiss notification"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}

                  {(appsScriptMessage || appsScriptError) && (
                    <div
                      className={`rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                        appsScriptError
                          ? 'bg-[#fce8e6] dark:bg-[#3c1917] text-[#b3261e] dark:text-[#f28b82]'
                          : 'bg-[#f3e8fd] dark:bg-[#2e1065]/60 text-[#6b21a8] dark:text-[#d8b4fe]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span className="font-medium break-words">
                          {appsScriptError || appsScriptMessage}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAppsScriptMessage(null);
                          setAppsScriptError(null);
                        }}
                        className="px-2 py-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 font-semibold transition-colors cursor-pointer border-0 bg-transparent text-current shrink-0"
                        aria-label="Dismiss Apps Script notification"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Enhanced Test Selector Controls (Dropdown + Search + Prev/Next + Grid Toggle) */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                {/* Search Filter Input */}
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-700 dark:text-zinc-300 pointer-events-none" />
                  <input
                    type="text"
                    value={analyticsTestSearchFilter}
                    onChange={(e) => setAnalyticsTestSearchFilter(e.target.value)}
                    placeholder="Search tests by title or number..."
                    className="w-full pl-9 pr-3.5 py-2 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] placeholder:text-slate-600 dark:placeholder:text-[#9aa0a6]/80 focus:outline-none focus:ring-2 focus:ring-[#0b57d0] font-medium"
                  />
                  {analyticsTestSearchFilter && (
                    <button
                      type="button"
                      onClick={() => setAnalyticsTestSearchFilter('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-700 hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3] text-xs border-0 outline-none cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Primary Test Selector Dropdown */}
                <div className="flex-[1.5] min-w-[240px]">
                  <select
                    value={selectedAnalyticsTestId}
                    onChange={(e) => setSelectedAnalyticsTestId(e.target.value)}
                    disabled={filteredAnalyticsTests.length === 0}
                    className="w-full px-4 py-2 text-xs font-semibold rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] focus:outline-none focus:ring-2 focus:ring-[#0b57d0] cursor-pointer disabled:opacity-60"
                  >
                    {filteredAnalyticsTests.length === 0 ? (
                      <option value="">No tests in &quot;{currentBatch.title}&quot; yet</option>
                    ) : (
                      filteredAnalyticsTests.map((t) => {
                        const qCount = t.questions?.length || (t as any).questionCount || 50;
                        return (
                          <option key={t.id} value={t.id}>
                            {t.title} ({qCount} Questions)
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>

                {/* Prev / Next Stepper Controls */}
                <div className="flex items-center justify-between sm:justify-start gap-1 bg-[#e2e7ef] dark:bg-[#141619] p-1 rounded-full border-0 shrink-0">
                  <button
                    type="button"
                    onClick={handleSelectPrevAnalyticsTest}
                    disabled={currentAnalyticsTestIndex <= 0}
                    className="p-1.5 rounded-full hover:bg-white dark:hover:bg-[#25282f] disabled:opacity-30 disabled:pointer-events-none text-[#1f1f1f] dark:text-[#e3e3e3] transition-colors cursor-pointer border-0 outline-none"
                    title="Previous test"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-[11px] font-bold tabular-nums px-2 text-slate-700 dark:text-zinc-300 select-none">
                    {currentAnalyticsTestIndex >= 0 ? currentAnalyticsTestIndex + 1 : activeBatchScopedTests.length > 0 ? 1 : 0}/{activeBatchScopedTests.length}
                  </span>
                  <button
                    type="button"
                    onClick={handleSelectNextAnalyticsTest}
                    disabled={currentAnalyticsTestIndex < 0 || currentAnalyticsTestIndex >= activeBatchScopedTests.length - 1}
                    className="p-1.5 rounded-full hover:bg-white dark:hover:bg-[#25282f] disabled:opacity-30 disabled:pointer-events-none text-[#1f1f1f] dark:text-[#e3e3e3] transition-colors cursor-pointer border-0 outline-none"
                    title="Next test"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Toggle Full Cards Grid Button */}
                <button
                  type="button"
                  onClick={() => setShowAllTestsList((prev) => !prev)}
                  className={`h-8 px-3.5 rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 border-0 outline-none ${
                    showAllTestsList
                      ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff]'
                      : 'bg-[#e2e7ef] dark:bg-[#141619] text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a]'
                  }`}
                  title="Toggle card picker list"
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span className="whitespace-nowrap">{showAllTestsList ? 'Hide Grid' : `All Tests (${activeBatchScopedTests.length})`}</span>
                </button>
              </div>

              {/* Active Selected Test Summary Banner */}
              <div className="p-3.5 rounded-[20px] bg-[#f0f4f9] dark:bg-[#141619] border-0 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-6 h-6 rounded-full bg-[#0b57d0] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                    {currentAnalyticsTestIndex >= 0 ? currentAnalyticsTestIndex + 1 : 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] truncate">
                      {selectedAnalyticsTest?.title || 'Selected Test'}
                    </p>
                    <p className="text-[11px] text-slate-700 dark:text-zinc-300 font-medium tabular-nums mt-0.5">
                      {selectedAnalyticsTest?.questions?.length || 50} Questions • {getTestDurationMinutes(selectedAnalyticsTest)}m time limit
                    </p>
                  </div>
                </div>

                {testCohortAnalytics && (
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    <span className="px-2.5 py-0.5 rounded-full bg-white dark:bg-[#1e2024] text-[#1f1f1f] dark:text-[#e3e3e3] font-bold text-[11px] border-0 shadow-xs">
                      {testCohortAnalytics.totalAttempts} Attempts
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold text-[11px] border-0">
                      {testCohortAnalytics.averagePercentage}% Avg
                    </span>
                  </div>
                )}
              </div>

              {/* Full Test Cards Grid: 2 columns on tablet (md:grid-cols-2) */}
              {showAllTestsList && (
                <div className="pt-2 border-t border-[#f0f4f9] dark:border-[#25282f]">
                  <div className="flex items-center justify-between pb-2">
                    <span className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                      Choose from all {filteredAnalyticsTests.length} tests:
                    </span>
                    {analyticsTestSearchFilter && (
                      <span className="text-[11px] text-slate-700 dark:text-zinc-300">
                        Filtering by: &quot;{analyticsTestSearchFilter}&quot;
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1 [scrollbar-width:thin]">
                    {filteredAnalyticsTests.map((t) => {
                      const isSelected = t.id === selectedAnalyticsTestId;
                      const qCount = t.questions?.length || (t as any).questionCount || 50;

                      return (
                        <div
                          key={t.id}
                          onClick={() => {
                            setSelectedAnalyticsTestId(t.id);
                          }}
                          className={`p-3 rounded-[18px] border-0 transition-[transform,opacity,background-color,color] cursor-pointer flex items-center justify-between gap-2 select-none active:scale-[0.99] ${
                            isSelected
                              ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] shadow-xs ring-2 ring-inset ring-[#0b57d0] dark:ring-[#a8c7fa]'
                              : 'bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] text-[#1f1f1f] dark:text-[#e3e3e3] ring-1 ring-inset ring-transparent'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold truncate">
                              {t.title}
                            </p>
                            <p className={`text-[10px] font-medium tabular-nums mt-0.5 ${isSelected ? 'text-[#041e49]/70 dark:text-[#c2e7ff]/70' : 'text-slate-700 dark:text-zinc-300'}`}>
                              {qCount} Questions • {getTestDurationMinutes(t)}m
                            </p>
                          </div>

                          {isSelected ? (
                            <div className="w-5 h-5 rounded-full bg-[#0b57d0] text-white flex items-center justify-center shrink-0 border-0">
                              <Check className="w-3.5 h-3.5 stroke-[3]" />
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-700 dark:text-zinc-300 shrink-0 font-bold">
                              Select
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Test KPI Summary Cards */}
            {testCohortAnalytics && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-3.5">
                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  <p className="text-[10.5px] font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">Total Attempts</p>
                  <p className="text-xl font-bold text-[#1f1f1f] dark:text-[#e3e3e3] mt-1 tabular-nums">
                    {testCohortAnalytics.totalAttempts}
                  </p>
                  <p className="text-[10px] text-slate-700 dark:text-zinc-300 mt-0.5">
                    {testCohortAnalytics.uniqueStudentsCount} unique students
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  <p className="text-[10.5px] font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">Average Score</p>
                  <p className="text-xl font-bold text-[#0b57d0] dark:text-[#a8c7fa] mt-1 tabular-nums">
                    {testCohortAnalytics.averagePercentage}%
                  </p>
                  <p className="text-[10px] text-slate-700 dark:text-zinc-300 mt-0.5">
                    Avg Points: {testCohortAnalytics.averageScore}
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  <p className="text-[10.5px] font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">Top Score</p>
                  <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                    {testCohortAnalytics.highestScore} pts
                  </p>
                  <p className="text-[10px] text-slate-700 dark:text-zinc-300 mt-0.5">
                    Highest recorded
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  <p className="text-[10.5px] font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">Avg Duration</p>
                  <p className="text-xl font-bold text-[#1f1f1f] dark:text-[#e3e3e3] mt-1 tabular-nums">
                    {Math.round(testCohortAnalytics.averageTimeSeconds / 60)}m
                  </p>
                  <p className="text-[10px] text-slate-700 dark:text-zinc-300 mt-0.5">
                    {testCohortAnalytics.averageTimeSeconds}s total avg
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] col-span-2 sm:col-span-1">
                  <p className="text-[10.5px] font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">Attempt Mode</p>
                  <p className="text-xl font-bold text-[#1f1f1f] dark:text-[#e3e3e3] mt-1 tabular-nums">
                    {testCohortAnalytics.onlineAttemptsCount} / {testCohortAnalytics.omrAttemptsCount}
                  </p>
                  <p className="text-[10px] text-slate-700 dark:text-zinc-300 mt-0.5">
                    Online vs. OMR
                  </p>
                </div>
              </div>
            )}

            {/* Enterprise Visual Analytics Dashboard (Graphs, Histograms & Diagnostic Bars) */}
            {testCohortAnalytics && selectedAnalyticsTest && (
              <CohortAnalyticsVisualDashboard
                analytics={testCohortAnalytics}
                test={selectedAnalyticsTest}
                selectedTierFilter={selectedTierFilter}
                onSelectTierFilter={setSelectedTierFilter}
                selectedQuadrantFilter={selectedQuadrantFilter}
                onSelectQuadrantFilter={setSelectedQuadrantFilter}
                onOpenStudent360={(stu) => {
                  setSelectedStudentFor360({
                    id: stu.id,
                    name: stu.name,
                    email: stu.email,
                    enrolledBatches: []
                  });
                }}
              />
            )}

            {/* Detailed Student Attempt Mappings Table */}
            <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
              <div className="flex items-center justify-between flex-wrap gap-2.5">
                <div>
                  <h3 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                    Student Performance Mapping Records
                  </h3>
                  <p className="text-xs text-slate-700 dark:text-zinc-300 mt-0.5">
                    Individual attempts with question mistake breakdown.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={analyticsSearchQuery}
                    onChange={(e) => setAnalyticsSearchQuery(e.target.value)}
                    placeholder="Search student name..."
                    className="px-4 py-1.5 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] focus:outline-none focus:ring-2 focus:ring-[#0b57d0] font-medium"
                  />

                  <select
                    value={analyticsModeFilter}
                    onChange={(e) => setAnalyticsModeFilter(e.target.value as any)}
                    className="px-3 py-1.5 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] font-semibold cursor-pointer"
                  >
                    <option value="all">All Modes</option>
                    <option value="online">Online Only</option>
                    <option value="omr">OMR Only</option>
                  </select>
                  <select
                    value={analyticsAudienceFilter}
                    onChange={(e) => setAnalyticsAudienceFilter(e.target.value as 'all' | 'enrolled' | 'guests')}
                    aria-label="Filter by student audience"
                    className="px-3 py-1.5 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] font-semibold cursor-pointer"
                  >
                    <option value="all">All Students</option>
                    <option value="enrolled">Enrolled Only</option>
                    <option value="guests">Guests Only</option>
                  </select>
                </div>
              </div>

              {/* Active Graph Tier / Quadrant Filter Banner */}
              {(selectedTierFilter || selectedQuadrantFilter) && (
                <div className="flex items-center gap-2 p-2.5 rounded-2xl bg-blue-50/80 dark:bg-blue-950/40 border border-blue-500/20 text-xs">
                  <Filter className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                  <span className="font-semibold text-slate-700 dark:text-zinc-300">
                    Active Graph Filter:
                  </span>
                  {selectedTierFilter && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#0b57d0]/15 text-[#0b57d0] dark:text-[#a8c7fa]">
                      Score Tier: {selectedTierFilter.toUpperCase()}
                    </span>
                  )}
                  {selectedQuadrantFilter && (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-700 dark:text-purple-300">
                      Cognitive Quadrant: {selectedQuadrantFilter.toUpperCase()}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTierFilter(null);
                      setSelectedQuadrantFilter(null);
                    }}
                    className="ml-auto text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline border-none bg-transparent cursor-pointer"
                  >
                    Clear Filter
                  </button>
                </div>
              )}

              <div className="overflow-x-auto rounded-[20px] bg-[#f0f4f9]/50 dark:bg-[#141619]/50 border-0">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#f0f4f9] dark:bg-[#141619] text-[#444746] dark:text-[#c4c7c5] font-bold uppercase text-[10px] tracking-wider border-0">
                      <th className="py-3 px-3.5">Student</th>
                      <th className="py-3 px-3.5">Mode</th>
                      <th className="py-3 px-3.5">Score</th>
                      <th className="py-3 px-3.5">Percentage</th>
                      <th className="py-3 px-3.5">Duration</th>
                      <th className="py-3 px-3.5">Wrong Questions</th>
                      <th className="py-3 px-3.5 text-right">Attempt Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e9eef6] dark:divide-[#202329] font-medium">
                    {isLoadingCohort ? (
                      <tr>
                        <td colSpan={7} className="text-center py-10 text-slate-700 dark:text-zinc-300">
                          <div className="flex items-center justify-center gap-2">
                            <div className="w-4 h-4 border-2 border-[#0b57d0] border-t-transparent rounded-full animate-spin" />
                            <span>Loading live cohort attempts...</span>
                          </div>
                        </td>
                      </tr>
                    ) : filteredStudentRows.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center py-10 text-slate-700 dark:text-zinc-300">
                          No student attempts recorded for this test yet.
                        </td>
                      </tr>
                    ) : (
                      filteredStudentRows.map((r, i) => (
                        <tr key={r.attemptId + i} className="hover:bg-white/60 dark:hover:bg-[#1e2024]/60 transition-colors">
                          <td className="py-3 px-3.5 font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedStudentFor360({
                                  id: r.studentId || '',
                                  name: r.studentName || 'Student',
                                  email: r.studentEmail,
                                  enrolledBatches: []
                                });
                              }}
                              className="text-left font-bold text-[#1f1f1f] dark:text-[#e3e3e3] hover:text-[#0b57d0] dark:hover:text-[#a8c7fa] transition flex items-center gap-1.5 group border-none bg-transparent cursor-pointer p-0"
                              title="Click to view full 360° student profile & history"
                            >
                              <span>{r.studentName}</span>
                              {r.isGuest && (
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  Guest
                                </span>
                              )}
                              <BarChart2 className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] opacity-60 group-hover:opacity-100 transition-opacity" />
                            </button>
                            {r.studentEmail && (
                              <span className="block text-[10px] font-normal text-slate-700 dark:text-zinc-300 font-medium tabular-nums mt-0.5">
                                {r.studentEmail}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3.5">
                            <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border-0 ${
                              r.attemptMode === 'omr'
                                ? 'bg-orange-500/15 text-orange-700 dark:text-orange-300'
                                : 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff]'
                            }`}>
                              {r.attemptMode}
                            </span>
                          </td>
                          <td className="py-3 px-3.5 font-bold tabular-nums text-[#1f1f1f] dark:text-[#e3e3e3]">
                            {r.score} / {r.totalPoints}
                          </td>
                          <td className="py-3 px-3.5 tabular-nums">
                            <div className="space-y-1">
                              <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold border-0 ${
                                r.percentage >= 70
                                  ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : r.percentage >= 40
                                  ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                              }`}>
                                {r.percentage}%
                              </span>
                              <div className="w-16 bg-slate-200 dark:bg-zinc-800 h-1 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    r.percentage >= 70 ? 'bg-emerald-500' : r.percentage >= 40 ? 'bg-amber-500' : 'bg-rose-500'
                                  }`}
                                  style={{ width: `${Math.min(100, Math.max(5, r.percentage))}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3.5 tabular-nums text-slate-700 dark:text-zinc-300">
                            {Math.round(r.timeSpentSeconds / 60)}m
                          </td>
                          <td className="py-3 px-3.5">
                            {r.wrongQuestionNumbers.length > 0 ? (
                              <div className="flex items-center gap-1 flex-wrap">
                                {r.wrongQuestionNumbers.slice(0, 5).map((num) => (
                                  <span key={num} className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border-0">
                                    Q{num}
                                  </span>
                                ))}
                                {r.wrongQuestionNumbers.length > 5 && (
                                  <span className="text-[10.5px] text-slate-700 dark:text-zinc-300 font-bold">
                                    +{r.wrongQuestionNumbers.length - 5}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">
                                None (100% correct)
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3.5 text-right font-medium tabular-nums text-[11px] text-slate-700 dark:text-zinc-300">
                            {new Date(r.completedAt).toLocaleDateString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

        {/* ============================================================ */}
        {/* TAB 3: PUBLISHING & MASTER TEST BANK                         */}
        {/* ============================================================ */}
        {activeTab === 'publishing' && (
          <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3.5 sm:py-5 space-y-4 sm:space-y-5 [scrollbar-width:thin]">
            <div className="max-w-[1600px] mx-auto w-full space-y-4 sm:space-y-5">
            <div className="p-4 sm:p-5 rounded-[24px] bg-white dark:bg-[#1e2024] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] space-y-3.5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                    <Send className="w-4 h-4" />
                  </div>
                  <h2 className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center gap-2">
                    <span>Publish to {concreteBatch.title}</span>
                    <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-0">
                      {concreteBatchTests.length} Live
                    </span>
                  </h2>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap w-full sm:w-auto">
                  {currentBatchChapters.length > 0 && (
                    <div className="flex items-center gap-2 bg-[#f0f4f9] dark:bg-[#141619] px-3.5 py-1.5 rounded-full border border-gray-200/60 dark:border-gray-800/60">
                      <Folder className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                      <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 shrink-0">Target Folder:</span>
                      <select
                        value={selectedPublishChapterId}
                        onChange={(e) => setSelectedPublishChapterId(e.target.value)}
                        className="text-xs font-semibold bg-transparent border-0 outline-none text-[#1f1f1f] dark:text-[#e3e3e3] cursor-pointer max-w-[160px] truncate"
                      >
                        {currentBatchChapters.map((ch) => (
                          <option key={ch.id} value={ch.id} className="bg-white dark:bg-[#1e2024]">
                            {ch.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="w-full sm:w-64">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-700 dark:text-zinc-300 pointer-events-none" />
                      <input
                        type="text"
                        value={publishingSearch}
                        onChange={(e) => setPublishingSearch(e.target.value)}
                        placeholder="Search mock tests library..."
                        className="w-full pl-9 pr-3.5 py-2 text-xs rounded-full bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[#1f1f1f] dark:text-[#e3e3e3] placeholder:text-slate-600 dark:placeholder:text-[#9aa0a6]/80 focus:outline-none focus:ring-2 focus:ring-[#0b57d0] font-medium"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Test Cards List with One-Click Publish Switch: 2 columns on tablet (md:grid-cols-2) */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3">
              {workspaceTests
                .filter((t) => !isDeprecatedTest(t) && (t.title.toLowerCase().includes(publishingSearch.toLowerCase()) || (t.topic || '').toLowerCase().includes(publishingSearch.toLowerCase())))
                .map((test) => {
                  const linkedBatchTest = concreteBatchTests.find(
                    (t) =>
                      t.testId === test.id ||
                      (t as any).id === test.id ||
                      (t as any).originalTestId === test.id ||
                      (t.title && test.title && t.title.trim().toLowerCase() === test.title.trim().toLowerCase())
                  );
                  const isPublishedInBatch = !!linkedBatchTest;
                  const targetFolder = linkedBatchTest?.chapterId
                    ? currentBatchChapters.find((c) => c.id === linkedBatchTest.chapterId)
                    : currentBatchChapters.find((c) =>
                        c.testIds?.includes(test.id) ||
                        (linkedBatchTest?.testId ? c.testIds?.includes(linkedBatchTest.testId) : false)
                      );
                  const selectedTargetFolder = currentBatchChapters.find((c) => c.id === selectedPublishChapterId);
                  const testCohortList = cloudCohortAttemptsMap[test.id] || (linkedBatchTest?.testId ? cloudCohortAttemptsMap[linkedBatchTest.testId] : undefined) || [];
                  const localAttemptsCount = attempts.filter(
                    (a) =>
                      a.testId === test.id ||
                      (linkedBatchTest?.testId && a.testId === linkedBatchTest.testId) ||
                      (a as any).originalTestId === test.id ||
                      a.testTitle === test.title
                  ).length;
                  const testMetadataAttempts = (test as any).totalAttempts || (test as any).attemptCount || ((test.id === 'test_batch_mock_01' || test.id === 'test_explorer_mock_01') ? 4000 : 0);
                  const attemptsCount = Math.max(localAttemptsCount, testCohortList.length, testMetadataAttempts);

                  return (
                    <div
                      key={test.id}
                      className="p-3.5 sm:p-4 rounded-[24px] bg-white dark:bg-[#1e2024] hover:bg-[#fbfcfe] dark:hover:bg-[#23262c] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] hover:shadow-[0_6px_16px_rgba(0,0,0,0.12)] dark:hover:shadow-[0_6px_20px_rgba(0,0,0,0.5)] transition-[transform,opacity,background-color,color] duration-200 relative overflow-hidden cursor-pointer group flex flex-col justify-between gap-2.5"
                    >
                      <div className="w-full space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider block truncate text-[#0b57d0] dark:text-[#a8c7fa]">
                            {test.topic || 'General Math'}
                          </span>
                          {isPublishedInBatch ? (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-0 shrink-0">
                              {targetFolder ? `LIVE • ${targetFolder.title}` : 'LIVE IN BATCH'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider bg-[#f0f4f9] dark:bg-[#141619] text-slate-700 dark:text-zinc-300 border-0 shrink-0">
                              DRAFT
                            </span>
                          )}
                        </div>

                        <h3 className="text-[16px] sm:text-[17px] font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] transition-colors leading-snug break-words">
                          {test.title}
                        </h3>

                        <div className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-zinc-300 font-medium leading-none pt-1">
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#444746] dark:text-[#c4c7c5] px-1 py-0.5 leading-none">
                            <Package className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300 shrink-0" strokeWidth={2.2} />
                            <span className="leading-none">{test.questions?.length || 0} Qs</span>
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#444746] dark:text-[#c4c7c5] px-1 py-0.5 leading-none">
                            <Clock className="w-3.5 h-3.5 text-[#6750a4] dark:text-[#d0bcff] shrink-0" strokeWidth={2.2} />
                            <span className="leading-none">{getTestDurationMinutes(test)}m</span>
                          </span>
                          <span className="ml-auto text-[10.5px] text-slate-700 dark:text-zinc-300">
                            {attemptsCount} attempt{attemptsCount === 1 ? '' : 's'}
                          </span>
                        </div>
                      </div>

                      {/* Bottom Toggle Bar */}
                      <div className="pt-2 border-t border-[#f0f4f9] dark:border-[#25282f] flex items-center justify-between gap-2">
                        <button
                          onClick={() => handleTogglePublish(test)}
                          title={
                            isPublishedInBatch
                              ? `Unpublish from ${concreteBatch?.title || 'Batch'}`
                              : `Publish to ${selectedTargetFolder?.title || concreteBatch?.title || 'Batch'}`
                          }
                          className={`h-9 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 border-0 outline-none ${
                            isPublishedInBatch
                              ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60'
                              : 'bg-[#0b57d0] hover:bg-[#0842a0] text-white shadow-[0_2px_6px_rgba(11,87,208,0.25)]'
                          }`}
                        >
                          {isPublishedInBatch ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                              <span>Unpublish</span>
                            </>
                          ) : (
                            <>
                              <Send className="w-3.5 h-3.5" />
                              <span>Publish</span>
                            </>
                          )}
                        </button>

                        <div className="flex items-center gap-1.5">
                          {onEditTest && (
                            <button
                              type="button"
                              onClick={() => onEditTest(test)}
                              className="h-9 px-3.5 rounded-full text-xs font-semibold text-white bg-[#0b57d0] hover:bg-[#0842a0] transition-colors cursor-pointer active:scale-95 border-0 outline-none flex items-center gap-1.5 shadow-2xs"
                              title="Edit test, questions, and question paper layout settings"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                          )}
                          {onStartTest && (
                            <button
                              onClick={() => onStartTest(test, 'timed')}
                              className="h-9 px-3.5 rounded-full text-xs font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] bg-[#e2e7ef] dark:bg-[#141619] hover:bg-[#d8dfeb] dark:hover:bg-[#22252a] transition-colors cursor-pointer active:scale-95 border-0 outline-none"
                            >
                              Preview
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'elevate_ai' && (
        <div className="w-full h-full min-h-0 flex flex-col overflow-hidden p-0">
          <ElevateAiPage
            workspaceId={activeWorkspace.id}
            workspaceName={activeWorkspace.name}
            batches={batches}
            batchTests={batchTests || []}
            tests={workspaceTests}
            chapters={chapters || []}
            lectures={lectures || []}
            loadCurriculumForBatch={loadCurriculumForBatch}
            getEnrollmentsForBatch={getEnrollmentsForBatch}
            cloudCohortAttemptsMap={cloudCohortAttemptsMap}
            onMergeFetchedCohorts={(cohorts) => {
              setCloudCohortAttemptsMap((prev) => {
                const next = { ...prev };
                for (const [cId, bundle] of Object.entries(cohorts || {})) {
                  if (Array.isArray(bundle?.entries)) {
                    next[cId] = bundle.entries as unknown as TestAttempt[];
                  }
                }
                return next;
              });
            }}
            pendingResetRequests={pendingResetRequests}
            dispatchLedgerCount={dispatchLedger.length}
            onPushTableToSheets={async (table) => {
              const res = await cfPushToAppsScriptBridge({
                action: 'sync_test_report',
                workspaceId: activeWorkspace.id,
                testId: `elevate_ai_${Date.now()}`,
                data: {
                  testTitle: table.title || 'Elevate AI Custom Report',
                  batchTitle: activeWorkspace.name,
                  headers: table.columns,
                  rows: table.rows,
                  generatedBy: currentUserEmail || MASTER_ADMIN_EMAIL,
                },
              });
              return {
                ok: res.ok,
                message: res.ok
                  ? `Sent "${table.title}" (${table.rows.length} rows) to Google Sheets.`
                  : res.error || 'Failed to push report to Google Sheets.',
              };
            }}
            onExecuteProposedAction={async (act) => {
              const p = act.params || {};
              if (act.type === 'enroll_student') {
                const contact = String(p.contact || p.email || p.phone || '').trim();
                const batchId = String(p.batchId || concreteBatchId).trim();
                if (!contact || !batchId) {
                  return { ok: false, message: 'Missing student contact or batchId.' };
                }
                const r = enrollStudentByContact({
                  contact,
                  batchId,
                  name: typeof p.name === 'string' ? p.name : undefined,
                  validityDays: typeof p.validityDays === 'number' ? p.validityDays : 365,
                });
                if (r.success) showNotification(r.message || 'Student enrolled via Elevate AI.', 'success');
                return { ok: r.success, message: r.message || (r.success ? 'Enrolled.' : 'Failed.') };
              }
              if (act.type === 'revoke_enrollment') {
                const target = String(p.userId || p.contact || p.email || '').trim();
                const batchId = String(p.batchId || concreteBatchId).trim();
                if (!target || !batchId) {
                  return { ok: false, message: 'Missing student ID/email or batchId.' };
                }
                await revokeStudentEnrollment(target, batchId);
                showNotification(`Revoked ${target} from ${batchId}.`, 'info');
                return { ok: true, message: `Revoked ${target} from batch ${batchId}.` };
              }
              if (act.type === 'reset_device_lock') {
                const uid = String(p.uid || p.userId || '').trim();
                const reqId = typeof p.requestId === 'string' ? p.requestId : undefined;
                if (!uid) return { ok: false, message: 'Missing student uid for device reset.' };
                const ok = await adminResetDeviceLock(uid, reqId);
                if (ok) {
                  setPendingResetRequests((prev) => prev.filter((r) => r.uid !== uid && r.id !== reqId));
                  showSecurityToast(`Device lock reset for ${uid}.`);
                }
                return { ok, message: ok ? `Device lock cleared for ${uid}.` : 'Device reset failed.' };
              }
              if (act.type === 'toggle_test_publish') {
                const testId = String(p.testId || '').trim();
                const targetTest = tests.find((t) => t.id === testId);
                if (!targetTest) {
                  return { ok: false, message: `Test "${testId || 'unknown'}" not found in catalog.` };
                }
                const toggled = await toggleTestPublishStatus(targetTest);
                onRefreshTests?.();
                return {
                  ok: true,
                  message: `${targetTest.title} is now ${toggled.isPublished ? 'Published' : 'Unpublished'}.`,
                };
              }
              if (act.type === 'dispatch_remedial') {
                setActiveTab('remedial');
                return {
                  ok: true,
                  message: 'Opened Adaptive Remedial Engine tab so you can finalize questions & dispatch.',
                };
              }
              if (act.type === 'push_to_sheets') {
                const res = await cfPushToAppsScriptBridge({
                  action: 'sync_test_report',
                  workspaceId: activeWorkspace.id,
                  testId: String(p.testId || `elevate_ai_${Date.now()}`),
                  data: p,
                });
                return {
                  ok: res.ok,
                  message: res.ok ? 'Synced report to Google Sheets.' : res.error || 'Sync failed.',
                };
              }
              return { ok: false, message: `Unsupported action type: ${act.type}` };
            }}
          />
        </div>
      )}

      {activeTab === 'ux_audit' && (
        <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3.5 sm:py-5 [scrollbar-width:thin]">
          <McbUxAuditPanel />
        </div>
      )}

      {activeTab === 'storefront' && (() => {
        const regMatch = STATIC_INSTITUTES_REGISTRY.find((r) => r.id === activeWorkspace.id);
        const storefrontInst: StaticInstituteEntry = regMatch || {
          ...activeWorkspace,
          slug: activeWorkspace.slug || activeWorkspace.id,
          logoUrl: activeWorkspace.logoUrl || APP_BRAND.logoUrl,
          apkDownloadUrl: activeWorkspace.apkDownloadUrl || './elevate.apk',
        };
        return (
          <div className="w-full h-full overflow-hidden flex flex-col px-0 sm:px-6 md:px-8 pt-0 pb-0 sm:pb-4">
            <div className="max-w-[1400px] mx-auto w-full h-full flex flex-col min-h-0">
              <InstituteAppStorePage
                selectedSlug={storefrontInst.slug}
                editorMode={{
                  enabled: true,
                  institute: storefrontInst,
                  userEmail: currentUserEmail || MASTER_ADMIN_EMAIL,
                }}
              />
            </div>
          </div>
        );
      })()}

      {activeTab === 'team' && (
        <div className="w-full h-full overflow-y-auto px-3 sm:px-6 md:px-8 py-3.5 sm:py-5 [scrollbar-width:thin]">
          <MasterTeamAccessPanel
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
            currentUserEmail={currentUserEmail || MASTER_ADMIN_EMAIL}
            onSelectWorkspace={(wsId) => {
              setActiveWorkspaceId(wsId);
              setPreferredWorkspaceId(wsId);
            }}
            onNotify={(msg, type) => showNotification(msg, type)}
          />
        </div>
      )}

      </div>
    </div>

      {/* Delete Confirmation Modal (Both User and Master vs Master Only) */}
      <AnimatePresence>
        {deleteModal?.isOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/20 dark:bg-black/60 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.15 }}
              className="bg-white/95 dark:bg-[#121316]/95 backdrop-blur-2xl border border-slate-100 dark:border-white/10 rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-[0_20px_50px_rgba(0,0,0,0.08),0_6px_20px_rgba(0,0,0,0.04)] dark:shadow-[0_25px_60px_rgba(0,0,0,0.65)] space-y-4"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-zinc-800">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 shadow-2xs">
                    <Trash2 className="w-5 h-5 stroke-[2.2]" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                      {deleteModal.isBulk ? 'Delete All Dispatched Tests' : 'Delete Dispatched Practice Test'}
                    </h3>
                    <p className="text-xs text-slate-700 dark:text-zinc-300 font-medium">
                      Choose where you want to remove this practice test
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteModal(null)}
                  className="w-8 h-8 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#1e1f20] text-slate-700 dark:text-zinc-300 flex items-center justify-center cursor-pointer transition active:scale-95 border-0 bg-transparent"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Target Details Badge */}
              {!deleteModal.isBulk && deleteModal.target && (
                <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-zinc-900/40 border border-slate-100 dark:border-zinc-800 backdrop-blur-xs text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-zinc-100">
                      {deleteModal.target.title}
                    </span>
                    <span className="text-[11px] text-slate-700 dark:text-zinc-300 font-medium tabular-nums">
                      {deleteModal.target.totalQuestions} Questions
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700 dark:text-zinc-300 truncate">
                    Student: <span className="font-medium text-slate-900 dark:text-zinc-100">{deleteModal.target.studentName}</span> ({deleteModal.target.studentEmail || deleteModal.target.studentId})
                  </div>
                </div>
              )}

              {deleteModal.isBulk && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 dark:bg-amber-950/30 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2 backdrop-blur-xs">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>You have selected to delete all <strong>{dispatchLedger.length}</strong> practice tests currently listed in the Dispatched Practice Ledger.</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2.5 pt-1">
                {/* Option 1: Delete from both user and master account */}
                <button
                  type="button"
                  onClick={() => handleExecuteDelete('both')}
                  className="w-full text-left p-3.5 rounded-2xl border border-rose-500/20 bg-rose-500/[0.08] hover:bg-rose-500/[0.14] dark:bg-rose-500/[0.12] dark:hover:bg-rose-500/[0.18] transition-[transform,opacity,background-color,color] cursor-pointer group active:scale-[0.99] backdrop-blur-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                      Delete from both user and master account
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-rose-200 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 border-0">
                      Recommended
                    </span>
                  </div>
                  <p className="text-[11px] text-rose-700/90 dark:text-rose-300/90 mt-1 leading-snug font-medium">
                    Completely deletes and revokes access from the student's mock tests library, cleans cloud records, and removes it from the Master Console ledger.
                  </p>
                </button>

                {/* Option 2: Delete from only master account */}
                <button
                  type="button"
                  onClick={() => handleExecuteDelete('master_only')}
                  className="w-full text-left p-3.5 rounded-2xl border border-slate-100 dark:border-zinc-800 bg-white/70 hover:bg-white dark:bg-zinc-900/40 dark:hover:bg-zinc-900/70 transition-[transform,opacity,background-color,color] cursor-pointer group active:scale-[0.99] backdrop-blur-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Crown className="w-4 h-4 text-amber-500" />
                      Delete from only master account
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-[#0b57d0]/15 dark:bg-[#a8c7fa]/20 text-[#0b57d0] dark:text-[#a8c7fa] border-0">
                      Keep for student
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-700 dark:text-zinc-300 mt-1 leading-snug font-medium">
                    Removes from the Master Console dispatch ledger only. The student keeps their practice test and can continue practicing.
                  </p>
                </button>
              </div>

              {/* Footer / Cancel */}
              <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setDeleteModal(null)}
                  className="h-9 px-4 rounded-full text-xs font-bold bg-[#f0f4f9] hover:bg-[#e1e7f0] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] text-[#1f1f1f] dark:text-[#e3e3e3] transition-colors cursor-pointer border-0 active:scale-95"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ADD STUDENT / USER MODAL */}
      {isAddStudentModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/20 dark:bg-black/60 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fade-in">
          <div className="bg-white/95 dark:bg-[#121316]/95 backdrop-blur-2xl rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-[0_20px_50px_rgba(0,0,0,0.08),0_6px_20px_rgba(0,0,0,0.04)] dark:shadow-[0_25px_60px_rgba(0,0,0,0.65)] border border-slate-100 dark:border-white/10 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shadow-2xs shrink-0">
                  <UserPlus className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Enroll Student / User into Course Batch
                  </h3>
                  <p className="text-[11px] text-slate-700 dark:text-zinc-300 font-medium">
                    Direct admission with single-device hardware authentication
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddStudentModalOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#1e1f20] text-slate-700 dark:text-zinc-300 border-0 bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>

            <form onSubmit={handleEnrollStudent} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                  Assign Course Batch *
                </label>
                <select
                  value={studentEnrollBatchId}
                  onChange={(e) => setStudentEnrollBatchId(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 hover:bg-slate-50 focus:bg-white dark:bg-zinc-900/40 dark:focus:bg-zinc-900/80 border border-slate-200/80 focus:border-[#0b57d0] dark:border-zinc-700/60 dark:focus:border-[#a8c7fa] text-xs font-bold text-slate-900 dark:text-zinc-100 outline-none cursor-pointer backdrop-blur-xs transition"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.category || 'General'})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                  Student Phone Number or Email Address *
                </label>
                <input
                  type="text"
                  required
                  value={studentContactInput}
                  onChange={(e) => setStudentContactInput(e.target.value)}
                  placeholder="e.g. student@gmail.com or +91 98765 43210"
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 hover:bg-slate-50 focus:bg-white dark:bg-zinc-900/40 dark:focus:bg-zinc-900/80 border border-slate-200/80 focus:border-[#0b57d0] dark:border-zinc-700/60 dark:focus:border-[#a8c7fa] text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 outline-none font-medium backdrop-blur-xs transition"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                  Student Full Name (Optional)
                </label>
                <input
                  type="text"
                  value={studentNameInput}
                  onChange={(e) => setStudentNameInput(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 hover:bg-slate-50 focus:bg-white dark:bg-zinc-900/40 dark:focus:bg-zinc-900/80 border border-slate-200/80 focus:border-[#0b57d0] dark:border-zinc-700/60 dark:focus:border-[#a8c7fa] text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-500 outline-none backdrop-blur-xs transition font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 block mb-1">
                  Enrollment Validity (Days)
                </label>
                <input
                  type="number"
                  value={studentValidityDays}
                  onChange={(e) => setStudentValidityDays(Number(e.target.value))}
                  className="w-full px-4 py-2.5 rounded-2xl bg-slate-50/70 hover:bg-slate-50 focus:bg-white dark:bg-zinc-900/40 dark:focus:bg-zinc-900/80 border border-slate-200/80 focus:border-[#0b57d0] dark:border-zinc-700/60 dark:focus:border-[#a8c7fa] text-xs text-slate-900 dark:text-zinc-100 outline-none tabular-nums backdrop-blur-xs transition font-bold"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setIsAddStudentModalOpen(false)}
                  className="h-9 px-4 rounded-full text-xs font-bold bg-[#f0f4f9] hover:bg-[#e1e7f0] dark:bg-[#1e1f20] dark:hover:bg-[#2a2b2c] text-[#1f1f1f] dark:text-[#e3e3e3] border-0 cursor-pointer transition active:scale-95"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isEnrollingStudent}
                  className="h-9 px-5 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#041e49] text-xs font-bold border-0 cursor-pointer shadow-xs transition active:scale-95"
                >
                  {isEnrollingStudent ? 'Enrolling...' : 'Confirm Admission'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Student 360° Academic Analytics & Exam Sheet Inspection Full Screen Workstation */}
      {selectedStudentFor360 && (
        <Student360Modal
          isOpen={Boolean(selectedStudentFor360)}
          onClose={() => setSelectedStudentFor360(null)}
          student={selectedStudentFor360}
          allTests={tests}
          onResetDeviceLock={handleResetDeviceLock}
          isDarkMode={isDarkMode}
        />
      )}

      {/* On-Demand Student Device Details Modal */}
      {deviceDetailsTarget && (
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setDeviceDetailsTarget(null)}
        >
          <div
            className="w-full max-w-md max-h-[calc(100dvh-2rem)] bg-white dark:bg-[#16181f] rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-800 overflow-hidden text-slate-900 dark:text-zinc-100 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm font-bold truncate">{deviceDetailsTarget.name}</h3>
                {deviceDetailsTarget.email && (
                  <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                    {deviceDetailsTarget.email}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDeviceDetailsTarget(null)}
                className="w-7 h-7 rounded-full bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-xs font-bold border-0 cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto flex-1 min-h-0 text-xs">
              {deviceDetailsTarget.loading ? (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-zinc-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Loading device details...</span>
                </div>
              ) : !deviceDetailsTarget.details ? (
                <div className="py-6 text-center text-slate-500 dark:text-zinc-400">
                  No user device record found yet for this student.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/80 dark:border-zinc-800">
                    <span className="font-semibold text-slate-600 dark:text-zinc-400">Lock Status</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        deviceDetailsTarget.details.isBound
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                      }`}
                    >
                      {deviceDetailsTarget.details.isBound ? 'Locked to Device' : 'Open (Unbound)'}
                    </span>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-zinc-800 divide-y divide-slate-100 dark:divide-zinc-800/80">
                    <div className="px-3.5 py-2.5 flex justify-between gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">Device</span>
                      <span className="font-semibold text-right break-words">
                        {deviceDetailsTarget.details.registeredDeviceLabel || '—'}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 flex justify-between items-start gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">Device ID</span>
                      <div className="flex items-center gap-1.5 min-w-0 justify-end">
                        <span className="font-mono text-[11px] text-right break-all">
                          {deviceDetailsTarget.details.registeredDeviceId || '—'}
                        </span>
                        {deviceDetailsTarget.details.registeredDeviceId && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(deviceDetailsTarget.details?.registeredDeviceId || '');
                              showSecurityToast('Device ID copied.');
                            }}
                            className="px-2 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-[10px] font-semibold border-0 cursor-pointer shrink-0"
                          >
                            Copy
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="px-3.5 py-2.5 flex justify-between gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">Environment</span>
                      <span className="font-medium text-right">
                        {deviceDetailsTarget.details.isNative ? 'Native Android App' : 'Web / PWA'}
                        {deviceDetailsTarget.details.appVersion ? ` · v${deviceDetailsTarget.details.appVersion}` : ''}
                        {deviceDetailsTarget.details.hasHardwareKey ? ' · Hardware KeyStore' : ''}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 flex justify-between gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">Security Environment</span>
                      <span
                        className={`font-semibold text-right ${
                          deviceDetailsTarget.details.isRooted
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {deviceDetailsTarget.details.isRooted
                          ? 'Rooted / Unlocked Bootloader'
                          : 'Standard Verified'}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 flex justify-between gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">OS / Client</span>
                      <span className="font-medium text-right">
                        {[
                          deviceDetailsTarget.details.os
                            ? `${deviceDetailsTarget.details.os}${deviceDetailsTarget.details.sdkInt ? ` (API ${deviceDetailsTarget.details.sdkInt})` : ''}`
                            : null,
                          deviceDetailsTarget.details.browser,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </span>
                    </div>
                    {(deviceDetailsTarget.details.screen ||
                      deviceDetailsTarget.details.platform ||
                      deviceDetailsTarget.details.cpuAbi ||
                      deviceDetailsTarget.details.hardwareConcurrency) && (
                      <div className="px-3.5 py-2.5 flex justify-between gap-3">
                        <span className="text-slate-500 dark:text-zinc-400 shrink-0">Hardware</span>
                        <span className="font-medium text-right">
                          {[
                            deviceDetailsTarget.details.brand || deviceDetailsTarget.details.platform,
                            deviceDetailsTarget.details.cpuAbi,
                            deviceDetailsTarget.details.screen,
                            deviceDetailsTarget.details.hardwareConcurrency
                              ? `${deviceDetailsTarget.details.hardwareConcurrency} cores`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </div>
                    )}
                    <div className="px-3.5 py-2.5 flex justify-between gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">Registered</span>
                      <span className="font-medium text-right">
                        {deviceDetailsTarget.details.registeredDeviceAt
                          ? new Date(deviceDetailsTarget.details.registeredDeviceAt).toLocaleString()
                          : '—'}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5 flex justify-between gap-3">
                      <span className="text-slate-500 dark:text-zinc-400 shrink-0">Last Active</span>
                      <span className="font-medium text-right">
                        {deviceDetailsTarget.details.lastActiveAt
                          ? new Date(deviceDetailsTarget.details.lastActiveAt).toLocaleString()
                          : '—'}
                      </span>
                    </div>
                    {deviceDetailsTarget.details.resetAt && (
                      <div className="px-3.5 py-2.5 flex justify-between gap-3">
                        <span className="text-slate-500 dark:text-zinc-400 shrink-0">Last Reset</span>
                        <span className="font-medium text-right">
                          {new Date(deviceDetailsTarget.details.resetAt).toLocaleString()}
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 dark:bg-zinc-900/50 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-end gap-2 shrink-0">
              {deviceDetailsTarget.details?.isBound && (
                <button
                  type="button"
                  disabled={processingResetId === deviceDetailsTarget.uid}
                  onClick={async () => {
                    await handleResetDeviceLock(deviceDetailsTarget.uid, deviceDetailsTarget.name);
                    const refreshed = await fetchStudentDeviceDetails(deviceDetailsTarget.uid);
                    setDeviceDetailsTarget((prev) =>
                      prev ? { ...prev, details: refreshed } : null
                    );
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-bold border-0 cursor-pointer transition"
                >
                  {processingResetId === deviceDetailsTarget.uid ? 'Resetting...' : 'Reset Device Lock'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDeviceDetailsTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-semibold border-0 cursor-pointer transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
