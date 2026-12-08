import React, { useState, useEffect, useMemo } from 'react';
import { APP_BRAND } from '../../config/appBrand';
import {
  Bell,
  ChevronLeft,
  Trash2,
  PlayCircle,
  BookOpen,
  Sparkles,
  FileText,
  ShieldCheck,
  X,
  ChevronRight,
  CheckCheck,
  Check,
  Megaphone,
  Plus,
  Radio,
  Loader2,
} from 'lucide-react';
import { type ActiveTab } from '../../types';
import {
  type AppNotification,
  deriveRealBatchNotifications,
  markNotificationIdAsRead,
  markAllNotificationIdsAsRead,
  NOTIFICATIONS_EVENT,
} from '../../lib/notifications';
import {
  getDeviceNotificationPermission,
  getDeviceNotificationPermissionSync,
  requestDeviceNotificationPermission,
  sendDeviceNotification,
} from '../../lib/deviceNotificationService';
import { useBackHandler } from '../../hooks/useBackNavigation';
import { useLazyList } from '../../hooks/useLazyList';
import { useApp } from '../../lms/LmsContext';
import { isMasterUser } from '../../lib/masterAccount';

interface NotificationsViewProps {
  onBack: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onOpenLiveClass?: (liveClassId: string, batchId?: string) => void;
  onOpenBatchLecture?: (batchId: string, chapterId: string | null, lectureId: string) => void;
  onOpenBatch?: (batchId: string) => void;
  onOpenTest?: (testId: string) => void;
  isDarkMode?: boolean;
  isDrawer?: boolean;
  onOpenCreatePost?: () => void;
}

interface ParsedLocation {
  batch: string;
  folders: string[];
  duration?: string;
  details?: string;
  rawFallback?: string;
}

function cleanBatchName(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const match = trimmed.match(/^\[(.*?)\]\s*(.*)$/);
  if (match) {
    const inside = match[1].trim();
    const rest = match[2].trim();
    return (!rest || rest.toLowerCase() === inside.toLowerCase()) ? inside : rest;
  }
  return trimmed.replace(/^\[(.*?)\]$/, '$1').trim();
}

function parseLocation(notif: AppNotification): ParsedLocation {
  const prefixRegex = /^(?:Course\s+Lecture|Lecture|Mock\s+Test|Test|Course)\b\s*[:•-]?\s*/i;

  let batch = cleanBatchName(notif.batchTitle || '');
  // Only blank out batch if it's purely one of the generic placeholder words
  if (/^(?:Lecture|Course|Test|Mock Test)$/i.test(batch)) {
    batch = '';
  } else if (/^(?:Course\s+Lecture|Lecture|Mock\s+Test|Course)\b\s*[:•-]/i.test(batch)) {
    batch = cleanBatchName(batch.replace(prefixRegex, '').trim());
  }

  if (batch) {
    const rawFolders = (
      notif.folderSegments && notif.folderSegments.length > 0
        ? notif.folderSegments
        : notif.folderPath
        ? notif.folderPath.split('.').filter(Boolean)
        : []
    );
    const folders = rawFolders
      .map(f => (/^(?:Lecture|Course)\b\s*[:•-]/i.test(f) ? f.replace(prefixRegex, '').trim() : f.trim()))
      .filter(f => Boolean(f) && !/^(?:Lecture|Course|Mock\s+Test|Test)$/i.test(f));

    return {
      batch,
      folders,
      duration: notif.durationText,
      details: notif.testDetails,
    };
  }

  // Fallback: parse raw message
  let raw = (notif.message || '').trim();
  raw = raw.replace(/^(?:Available\s+in|Scheduled\s+in|In)\s+/i, '');
  while (/^(?:Course\s+Lecture|Lecture|Mock\s+Test|Test|Course)\b\s*[:•-]?\s*/i.test(raw)) {
    raw = raw.replace(/^(?:Course\s+Lecture|Lecture|Mock\s+Test|Test|Course)\b\s*[:•-]?\s*/i, '').trim();
  }

  let duration: string | undefined;
  const durationMatch = raw.match(/\((\d+\s*(?:mins?|m|hours?|h))\)/i);
  if (durationMatch) {
    duration = durationMatch[0];
    raw = raw.replace(durationMatch[0], '').trim();
  }

  let details: string | undefined;
  const testDetailsMatch = raw.match(/[•\s]+(\d+\s*Questions?.*)$/i);
  if (testDetailsMatch) {
    details = testDetailsMatch[1].trim();
    raw = raw.replace(testDetailsMatch[0], '').trim();
  }

  let rawSegments: string[] = [];
  if (raw.includes('•')) {
    rawSegments = raw.split('•').flatMap(s => s.includes('.') ? s.split('.') : s).map(s => s.trim()).filter(Boolean);
  } else if (raw.includes('.')) {
    rawSegments = raw.split('.').map(s => s.trim()).filter(Boolean);
  } else if (raw.includes('/')) {
    rawSegments = raw.split('/').map(s => s.trim()).filter(Boolean);
  } else if (raw) {
    rawSegments = [raw];
  }

  const cleanSegments = rawSegments
    .map(s => s.replace(prefixRegex, '').trim())
    .filter(s => Boolean(s) && !/^(?:Lecture|Course|Mock\s+Test|Test)$/i.test(s));

  if (cleanSegments.length > 0) {
    return {
      batch: cleanBatchName(cleanSegments[0]),
      folders: cleanSegments.slice(1),
      duration,
      details,
    };
  }

  return {
    batch: '',
    folders: [],
    rawFallback: notif.message,
  };
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  onBack,
  onNavigateTab,
  onOpenLiveClass,
  onOpenBatchLecture,
  onOpenBatch,
  onOpenTest,
  isDrawer = false,
  onOpenCreatePost,
}) => {
  const {
    user,
    batches,
    lectures,
    chapters,
    announcements,
    batchTests,
    isEnrolled,
    deleteAnnouncement,
    refreshLiveClasses,
    hasMoreAnnouncementBuckets,
    isLoadingMoreAnnouncements,
    loadOlderAnnouncements,
  } = useApp();
  const [readVersion, setReadVersion] = useState(0);
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'unread' | 'lecture' | 'test' | 'post'>('all');
  const [notifPermission, setNotifPermission] = useState<'granted' | 'denied' | 'default'>(() => {
    return getDeviceNotificationPermissionSync();
  });
  const [hasCheckedPermission, setHasCheckedPermission] = useState<boolean>(() => {
    return getDeviceNotificationPermissionSync() === 'granted';
  });
  const [isRequestingPermission, setIsRequestingPermission] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    getDeviceNotificationPermission().then((status) => {
      if (isMounted) {
        setNotifPermission(status);
        setHasCheckedPermission(true);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleEnableNotifications = async () => {
    setIsRequestingPermission(true);
    try {
      const granted = await requestDeviceNotificationPermission();
      if (granted) {
        setNotifPermission('granted');
        await sendDeviceNotification({
          title: `${APP_BRAND.name} Updates Enabled`,
          body: 'You will receive instant alerts for new curriculum lectures, mock tests, and announcements.',
          id: 101,
        });
        showToast('Notifications enabled on your device!');
      } else {
        setNotifPermission('denied');
        showToast('Notification permission was not granted.');
      }
    } catch (err) {
      console.warn('Failed to enable notifications:', err);
    } finally {
      setIsRequestingPermission(false);
    }
  };

  const isMaster = isMasterUser(user);
  const canSeeAllBatchAlerts = isMaster || user?.role === 'admin' || (user as any)?.role === 'teacher';
  const enrolledBatches = useMemo(() => batches.filter((b) => isEnrolled(b.id)), [batches, isEnrolled]);
  const enrolledBatchIds = useMemo(() => enrolledBatches.map((b) => b.id), [enrolledBatches]);

  // Refresh live classes whenever Updates view is opened so active live streams appear immediately
  useEffect(() => {
    void refreshLiveClasses(true);
  }, [refreshLiveClasses]);

  // Real-time synchronization on read/dismissed event
  useEffect(() => {
    const handleUpdate = () => {
      setReadVersion((v) => v + 1);
    };
    window.addEventListener(NOTIFICATIONS_EVENT, handleUpdate);
    window.addEventListener('storage', handleUpdate);
    return () => {
      window.removeEventListener(NOTIFICATIONS_EVENT, handleUpdate);
      window.removeEventListener('storage', handleUpdate);
    };
  }, []);

  // Standardized Back Handler
  useBackHandler({
    isOpen: true,
    priority: isDrawer ? 45 : 30,
    id: isDrawer ? 'notifications_drawer_back' : 'notifications_view_back',
    onBack,
  });

  // Derive authentic batch notifications directly from real curriculum data (strictly filtered by user's enrolled batches)
  const notifications = useMemo(() => {
    return deriveRealBatchNotifications({
      batches,
      lectures,
      chapters,
      announcements,
      batchTests,
      enrolledBatchIds,
      isMaster: canSeeAllBatchAlerts,
    });
  }, [batches, lectures, chapters, announcements, batchTests, enrolledBatchIds, canSeeAllBatchAlerts, readVersion]);

  const unreadCount = useMemo(() => {
    return notifications.filter((n) => !n.read).length;
  }, [notifications]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (selectedFilter === 'unread') return !n.read;
      if (selectedFilter === 'all') return true;
      return n.category === selectedFilter;
    });
  }, [notifications, selectedFilter]);

  const {
    visibleItems: visibleNotifications,
    hasMore: hasMoreLocal,
    sentinelRef,
  } = useLazyList(filteredNotifications, {
    initialCount: 15,
    step: 15,
    rootMargin: '250px',
    resetKey: selectedFilter,
  });

  // When user scrolls to the end of locally cached items, fetch the next older bucket (cache-first)
  useEffect(() => {
    if (!hasMoreLocal && hasMoreAnnouncementBuckets && !isLoadingMoreAnnouncements) {
      void loadOlderAnnouncements();
    }
  }, [hasMoreLocal, hasMoreAnnouncementBuckets, isLoadingMoreAnnouncements, loadOlderAnnouncements]);

  const formatRelativeTime = (isoString: string): string => {
    try {
      const date = new Date(isoString);
      if (isNaN(date.getTime())) return 'Recently';

      const diffMs = Date.now() - date.getTime();
      const diffMins = Math.floor(diffMs / (1000 * 60));
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

      if (diffMins < 2) return 'Just now';
      if (diffMins < 60) return `${diffMins}m ago`;
      if (diffHours < 24) return `${diffHours}h ago`;
      if (diffDays === 1) return 'Yesterday';
      if (diffDays < 7) return `${diffDays}d ago`;
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return 'Recently';
    }
  };

  const handleItemClick = (notification: AppNotification) => {
    markNotificationIdAsRead(notification.id);

    // If it's a live class update, join the live class room directly!
    if ((notification.targetLiveClassId || notification.isLive) && onOpenLiveClass) {
      onOpenLiveClass(notification.targetLiveClassId || '', notification.targetBatchId);
      if (isDrawer) onBack();
      return;
    }

    // If it's a real lecture in a batch, open it directly!
    if (notification.targetLectureId && notification.targetBatchId && onOpenBatchLecture) {
      onOpenBatchLecture(
        notification.targetBatchId,
        notification.targetChapterId || null,
        notification.targetLectureId
      );
      if (isDrawer) onBack();
      return;
    }

    // If it's a real batch test
    if (notification.targetTestId && onOpenTest) {
      onOpenTest(notification.targetTestId);
      if (isDrawer) onBack();
      return;
    }

    // If it's a batch announcement or batch
    if (notification.targetBatchId && onOpenBatch) {
      onOpenBatch(notification.targetBatchId);
      if (isDrawer) onBack();
      return;
    }

    // Fallback tab navigation
    if (notification.actionTab) {
      onNavigateTab(notification.actionTab);
      if (isDrawer) onBack();
    }
  };

  const getCategoryMeta = (category: AppNotification['category']) => {
    switch (category) {
      case 'lecture':
        return {
          icon: PlayCircle,
          label: 'Videos',
          badgeBg: 'bg-blue-100 dark:bg-blue-950/70 text-[#0b57d0] dark:text-[#a8c7fa]',
        };
      case 'test':
        return {
          icon: BookOpen,
          label: 'Test',
          badgeBg: 'bg-blue-100 dark:bg-blue-950/70 text-[#0b57d0] dark:text-[#a8c7fa]',
        };
      case 'ai':
        return {
          icon: Sparkles,
          label: 'Theta AI',
          badgeBg: 'bg-blue-100 dark:bg-blue-950/70 text-[#0b57d0] dark:text-[#a8c7fa]',
        };
      case 'notes':
        return {
          icon: FileText,
          label: 'Study Notes',
          badgeBg: 'bg-blue-100 dark:bg-blue-950/70 text-[#0b57d0] dark:text-[#a8c7fa]',
        };
      case 'post':
        return {
          icon: Megaphone,
          label: 'Post',
          badgeBg: 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300',
        };
      case 'system':
      default:
        return {
          icon: ShieldCheck,
          label: 'Batch Update',
          badgeBg: 'bg-blue-100 dark:bg-blue-950/70 text-[#0b57d0] dark:text-[#a8c7fa]',
        };
    }
  };

  const filterTabs = [
    { id: 'all', label: 'All', icon: Sparkles },
    { id: 'unread', label: 'Unread', icon: Bell, count: unreadCount },
    { id: 'lecture', label: 'Videos', icon: PlayCircle },
    { id: 'test', label: 'Tests', icon: BookOpen },
    { id: 'post', label: 'Posts', icon: Megaphone },
  ];

  return (
    <div className={`w-full ${isDrawer ? 'h-full bg-white dark:bg-[#121316]' : 'h-full min-h-[100dvh] bg-white dark:bg-[#0b0c10]'} text-[#1f1f1f] dark:text-[#e3e3e3] flex flex-col overflow-hidden touch-pan-y`}>
      {/* Fixed Sticky Header without any partition line or border */}
      <header className={`sticky top-0 z-30 bg-white dark:bg-[#121316] ${
        isDrawer 
          ? 'border-0 border-none shadow-none p-3 sm:p-4 pb-2.5 space-y-2.5 shrink-0' 
          : 'border-0 border-none shadow-none pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.65rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.75rem)] pb-3 px-3 sm:px-6 shrink-0'
      } transition-colors select-none`}>
        <div className={`${isDrawer ? 'w-full space-y-2.5' : 'max-w-4xl mx-auto space-y-3'}`}>
          {/* Top Row: Back Arrow / Bell Icon, Title, Count, Actions */}
          <div className="flex items-center justify-between gap-2 sm:gap-3 pt-0.5 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              {!isDrawer ? (
                <button
                  id="notifications-back-btn"
                  type="button"
                  onClick={onBack}
                  title="Back"
                  aria-label="Back"
                  className="w-9 h-9 -ml-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#1f1f1f] dark:text-[#e3e3e3] border-none bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95 shrink-0"
                >
                  <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.2]" />
                </button>
              ) : (
                <div className="w-8 h-8 rounded-full bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/15 flex items-center justify-center text-[#0b57d0] dark:text-[#a8c7fa] shrink-0">
                  <Bell className="w-4 h-4 stroke-[2.2]" />
                </div>
              )}
              <div className="flex items-center gap-2 min-w-0">
                <h1 className={`${isDrawer ? 'text-lg sm:text-xl' : 'text-[1.15rem] sm:text-2xl'} font-extrabold tracking-tight text-[#1f1f1f] dark:text-white whitespace-nowrap`}>
                  Updates
                </h1>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] text-[11px] sm:text-xs font-mono font-bold shadow-xs shrink-0">
                    {unreadCount}
                  </span>
                )}
              </div>
            </div>

            {/* Action Header: Allow Notifications, Mark All as Read & Drawer Close Button */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {isMaster && onOpenCreatePost && (
                <button
                  type="button"
                  id="notifications-create-post-btn"
                  onClick={onOpenCreatePost}
                  title="Create Broadcast Post"
                  aria-label="Create Broadcast Post"
                  className="h-8 px-2.5 sm:px-3.5 rounded-full bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-xs font-bold transition cursor-pointer outline-none border-0 flex items-center gap-1.5 shadow-xs select-none shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0 stroke-[2.8] text-white" />
                  {isDrawer ? (
                    <span className="hidden sm:inline">New Post</span>
                  ) : unreadCount > 0 ? (
                    <>
                      <span className="sm:hidden">Post</span>
                      <span className="hidden sm:inline">New Post</span>
                    </>
                  ) : (
                    <span>New Post</span>
                  )}
                </button>
              )}

              {unreadCount > 0 && (
                <button
                  type="button"
                  id="notifications-mark-all-read-btn"
                  onClick={() => markAllNotificationIdsAsRead(notifications.map((n) => n.id))}
                  title="Mark all updates as read"
                  aria-label="Mark all updates as read"
                  className={`h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-bold transition active:scale-95 cursor-pointer outline-none border-0 flex items-center justify-center gap-1.5 shrink-0 ${
                    isDrawer || (isMaster && onOpenCreatePost)
                      ? 'w-8 sm:w-auto sm:px-3.5'
                      : 'px-3 sm:px-3.5'
                  }`}
                >
                  <CheckCheck className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
                  <span className={isDrawer || (isMaster && onOpenCreatePost) ? 'hidden sm:inline' : ''}>Mark Read</span>
                </button>
              )}

              {isDrawer && (
                <button
                  type="button"
                  id="notifications-drawer-close-btn"
                  onClick={onBack}
                  title="Close Updates"
                  aria-label="Close Updates"
                  className="w-8 h-8 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-700 dark:text-zinc-300 border-none bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95 shrink-0"
                >
                  <X className="w-5 h-5 stroke-[2.2]" />
                </button>
              )}
            </div>
          </div>

          {/* Filter Tabs using the Official Solid Blue Active Toggle of App UI with Round Pill Shape */}
          <div className="flex items-center space-x-1.5 border-none pb-0.5 overflow-x-auto scrollbar-none">
            {filterTabs.map((tab) => {
              const isSelected = selectedFilter === tab.id;
              const TabIcon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedFilter(tab.id as any)}
                  className={`h-8 px-3 sm:px-4 rounded-full text-xs transition-all flex items-center space-x-1.5 outline-none cursor-pointer active:scale-95 border-0 shrink-0 ${
                    isSelected
                      ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#062e6f] font-bold shadow-xs'
                      : 'bg-transparent text-slate-700 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-100/80 dark:hover:bg-zinc-800/60 font-semibold'
                  }`}
                >
                  <TabIcon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'stroke-[2.5]' : 'stroke-[2]'}`} />
                  <span>{tab.label}</span>
                  {tab.count !== undefined && tab.count > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                        isSelected
                          ? 'bg-white/25 dark:bg-[#062e6f]/25 text-white dark:text-[#062e6f]'
                          : 'bg-slate-200 dark:bg-zinc-700 text-slate-800 dark:text-zinc-200'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Scrollable Notification List Messages Body */}
      <div 
        className={`flex-1 min-h-0 ${isDrawer ? 'w-full px-2.5 sm:px-4 pb-16 pt-1' : 'max-w-4xl w-full mx-auto px-2 sm:px-6 pb-28 sm:pb-28 md:pb-16 pt-1'} overflow-y-auto overscroll-contain touch-pan-y`}
        style={{
          WebkitOverflowScrolling: 'touch',
          touchAction: 'pan-y'
        }}
      >
        {/* Floating Toast Alert */}
        {toastMessage && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-slate-900/90 dark:bg-white/95 text-white dark:text-slate-900 text-xs font-bold shadow-lg flex items-center gap-2 backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 duration-200">
            <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600 stroke-[2.5]" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Compact Permission Prompt Bar */}
        {hasCheckedPermission && notifPermission !== 'granted' && (
          <div className="mb-3 px-3 py-2 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100/80 dark:border-blue-900/40 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0 stroke-[2.2]" />
              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200 truncate">
                Enable push alerts for lectures & tests
              </span>
            </div>
            <button
              type="button"
              onClick={handleEnableNotifications}
              disabled={isRequestingPermission}
              className="h-7 px-3 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#041e49] text-xs font-bold shrink-0 transition active:scale-95 cursor-pointer border-0"
            >
              {isRequestingPermission ? 'Enabling...' : 'Allow'}
            </button>
          </div>
        )}

        {/* Minimal Updates Feed (Lazy-scrolled 15 messages at a time) */}
        {visibleNotifications.length > 0 ? (
          <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 pt-1">
            {visibleNotifications.map((notif) => {
              const isLiveNotif = Boolean(notif.isLive || notif.targetLiveClassId);
              const meta = isLiveNotif
                ? {
                    icon: Radio,
                    label: 'Live Class',
                    badgeBg: 'bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400',
                  }
                : getCategoryMeta(notif.category);
              const IconComp = meta.icon;

              let rawTitle = (notif.title || '').trim();
              const bracketMatch = rawTitle.match(/^\[(.*?)\]\s*(.*)$/);
              if (bracketMatch) {
                const inside = bracketMatch[1].trim();
                const rest = bracketMatch[2].trim();
                rawTitle = (!rest || rest.toLowerCase() === inside.toLowerCase()) ? inside : rest;
              }

              const displayTitle = notif.category === 'test'
                ? rawTitle.replace(/^\[?Mock\s+Test\]?\s*[:-]?\s*/i, '').replace(/^Test\s*[:-]?\s*/i, '').trim() || 'Test'
                : notif.category === 'lecture'
                ? rawTitle.replace(/^Course\s+Lecture\s*[:-]?\s*/i, '').replace(/^Lecture\s*[:-]?\s*/i, '').trim() || 'Lecture'
                : rawTitle;

              const loc = parseLocation(notif);

              return (
                <div
                  key={notif.id}
                  onClick={() => handleItemClick(notif)}
                  className="cv-auto-row group relative px-2.5 sm:px-3.5 py-3 rounded-2xl bg-transparent hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 border-0 transition-colors duration-150 cursor-pointer flex items-start gap-2.5 sm:gap-3.5 touch-manipulation"
                >
                  <div className={`w-9 h-9 rounded-full ${meta.badgeBg} flex items-center justify-center shrink-0 mt-0.5 border-0`}>
                    <IconComp className="w-4 h-4 stroke-[2.2]" />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`font-bold text-[11px] uppercase tracking-wide truncate ${
                          isLiveNotif ? 'text-red-600 dark:text-red-400' : 'text-[#0b57d0] dark:text-[#a8c7fa]'
                        }`}>
                          {meta.label}
                        </span>
                        {notif.authorName && (
                          <span className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium truncate">
                            • {notif.authorName}
                          </span>
                        )}
                        {!notif.read && (
                          <span className="w-2 h-2 rounded-full bg-[#0b57d0] dark:bg-[#a8c7fa] shrink-0" title="Unread" />
                        )}
                      </div>
                      <span className="text-slate-500 dark:text-zinc-400 font-medium text-[11px] whitespace-nowrap shrink-0">
                        {formatRelativeTime(notif.timestamp)}
                      </span>
                    </div>

                    <h3 className={`text-sm sm:text-[15px] tracking-tight leading-snug mt-0.5 font-bold ${
                      !notif.read ? 'text-slate-900 dark:text-white' : 'text-slate-800 dark:text-zinc-200'
                    }`}>
                      {displayTitle}
                    </h3>

                    {(loc.batch || loc.rawFallback || notif.message) && (
                      <div className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed mt-0.5 line-clamp-2">
                        {loc.batch ? (
                          <span className="inline-flex items-center flex-wrap">
                            <span className="text-[#0b57d0] dark:text-[#a8c7fa] font-semibold">
                              {loc.batch}
                            </span>

                            {loc.folders.map((segment, idx) => (
                              <React.Fragment key={idx}>
                                <span className="text-slate-400 mx-1 select-none">•</span>
                                <span className="text-slate-600 dark:text-zinc-300 font-medium">
                                  {segment}
                                </span>
                              </React.Fragment>
                            ))}

                            {loc.duration ? (
                              <span className="text-slate-500 dark:text-zinc-400 ml-1.5">
                                {loc.duration}
                              </span>
                            ) : null}

                            {loc.details ? (
                              <span className="text-slate-500 dark:text-zinc-400 inline-flex items-center">
                                <span className="text-slate-400 mx-1 select-none">•</span>
                                {loc.details}
                              </span>
                            ) : null}
                          </span>
                        ) : (
                          <span>{loc.rawFallback || notif.message}</span>
                        )}
                      </div>
                    )}

                    {notif.imageUrl && (
                      <div className="mt-2 rounded-xl overflow-hidden bg-slate-100 dark:bg-zinc-900 max-h-56 sm:max-h-72">
                        <img
                          src={notif.imageUrl}
                          alt={notif.title}
                          className="w-full h-auto max-h-56 sm:max-h-72 object-cover rounded-xl"
                          loading="lazy"
                        />
                      </div>
                    )}

                    {(notif.actionLabel || (isMaster && notif.announcementId && !isLiveNotif)) && (
                      <div className="mt-2 flex items-center justify-between">
                        {isMaster && notif.announcementId && !isLiveNotif ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (window.confirm('Delete this broadcast post?')) {
                                deleteAnnouncement(notif.announcementId!);
                              }
                            }}
                            className="p-1.5 rounded-full text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors border-0 bg-transparent cursor-pointer"
                            title="Delete post"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : <span />}

                        {notif.actionLabel && (
                          <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-3 py-1 rounded-full transition-all ${
                            isLiveNotif
                              ? 'text-white bg-red-600 group-hover:bg-red-700 shadow-xs'
                              : 'text-[#0b57d0] dark:text-[#a8c7fa] bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/15 group-hover:bg-[#0b57d0] group-hover:text-white dark:group-hover:bg-[#a8c7fa] dark:group-hover:text-[#062e6f]'
                          }`}>
                            {notif.actionLabel}
                            <ChevronRight className="w-3 h-3 stroke-[2.5]" />
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {(hasMoreLocal || hasMoreAnnouncementBuckets || isLoadingMoreAnnouncements) && (
              <div
                ref={sentinelRef}
                className="py-5 flex items-center justify-center gap-2 text-xs font-medium text-slate-400 dark:text-zinc-500"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isLoadingMoreAnnouncements ? 'Loading older updates...' : 'Scroll for more'}</span>
              </div>
            )}
          </div>
        ) : (
          /* Minimal Empty State */
          <div className="py-20 text-center space-y-2.5 bg-transparent border-0 shadow-none">
            <div className="w-11 h-11 rounded-full bg-[#f0f4f9] dark:bg-zinc-800/80 flex items-center justify-center mx-auto text-slate-500 dark:text-zinc-400">
              <Bell className="w-5 h-5 stroke-[2]" />
            </div>
            <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">
              {selectedFilter === 'unread' ? 'No unread updates' : 'No updates yet'}
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
