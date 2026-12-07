import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Play,
  Pause,
  X,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Plus,
  Trash2,
  ChevronRight,
  BookOpen,
  Folder,
  ListVideo,
  Maximize2,
  RotateCcw,
  RotateCw,
  PictureInPicture2,
  MessageSquare,
} from 'lucide-react';
import { CloakedVideoPlayer } from './CloakedVideoPlayer';
import { LiveChatReplayPanel } from '../live/LiveChatReplayPanel';
import { GoogleDriveFileViewerModal, type DriveViewerItem } from '../viewer/GoogleDriveFileViewerModal';
import { useApp } from '../../../lms/LmsContext';
import { auth } from '../../../lib/firebase';
import { isMasterUser } from '../../../lib/masterAccount';
import { isImageFile } from '../../../lib/filePreviewUtils';
import { formatDuration, getLectureThumbnailUrl, deobfuscateDocumentSource } from '../../../lms/security';
import { useBackHandler, isBrowserFullscreen, exitBrowserFullscreen } from '../../../hooks/useBackNavigation';
import { usePlayerMorphTransition } from '../../../hooks/usePlayerMorphTransition';
import { useLazyList } from '../../../hooks/useLazyList';
import { enterNativePip, isNativeAndroid, setNativePlaybackPlaying, unlockOrientationPortrait, showNativeStatusBar } from '../../../lib/nativeHardwareBridge';
import type { TimelineMilestone, Lecture } from '../../../lms/types';

export interface PersistentPlaybackData {
  lectureId: string;
  lectureTitle: string;
  lectureDescription?: string;
  batchId: string;
  batchTitle: string;
  chapterId?: string | null;
  thumbnailUrl?: string;
  durationMinutes?: number;
  encryptedVideoId: string;
  milestones?: TimelineMilestone[];
  isMinimized: boolean;
  isPlaying?: boolean;
}

interface GlobalPersistentPlayerProps {
  playback: PersistentPlaybackData | null;
  onUpdatePlayback: React.Dispatch<React.SetStateAction<PersistentPlaybackData | null>>;
  onClose: () => void;
  activeTab: string;
  user: any;
  isInsideBatch?: boolean;
}

export const GlobalPersistentPlayer: React.FC<GlobalPersistentPlayerProps> = ({
  playback,
  onUpdatePlayback,
  onClose,
  activeTab,
  user,
  isInsideBatch = false,
}) => {
  const {
    batches = [],
    lectures = [],
    chapters = [],
    watchProgress,
    personalNotes,
    addPersonalNote,
    deletePersonalNote,
    updateWatchProgress,
    isEnrolled,
    isGuestAllowedForBatch,
    user: lmsUser,
  } = useApp();

  const [currentPlaybackSec, setCurrentPlaybackSec] = useState<number>(0);
  const [totalDuration, setTotalDuration] = useState<number>(0);
  const [seekSeconds, setSeekSeconds] = useState<number | null>(null);
  const [noteInputText, setNoteInputText] = useState<string>('');
  const [showArchivedLiveChat, setShowArchivedLiveChat] = useState<boolean>(false);

  // Determine authorization: student enrolled or guest mode enabled
  const isUserAllowed = useMemo(() => {
    if (!playback?.batchId) return true;
    return isEnrolled(playback.batchId) || isGuestAllowedForBatch(playback.batchId);
  }, [playback?.batchId, isEnrolled, isGuestAllowedForBatch]);

  // Construct effective LMS user profile with enrolled batch ids
  const effectiveUser = useMemo(() => {
    if (lmsUser && Array.isArray(lmsUser.enrolledBatchIds)) return lmsUser;
    const enrolledIds = playback?.batchId ? [playback.batchId] : [];
    if (user) {
      return {
        ...user,
        id: user.uid || user.id || 'student',
        name: user.displayName || user.name || 'Student',
        role: user.role || 'student',
        enrolledBatchIds: user.enrolledBatchIds || enrolledIds,
      };
    }
    return {
      id: 'guest',
      name: 'Student',
      role: 'student',
      enrolledBatchIds: enrolledIds,
    };
  }, [lmsUser, user, playback?.batchId]);

  // Auto-pause when entering taking an exam or OMR test
  useEffect(() => {
    if (activeTab === 'take-test' || activeTab === 'omr-test') {
      onUpdatePlayback((prev) => (prev ? { ...prev, isPlaying: false } : null));
    }
  }, [activeTab, onUpdatePlayback]);

  // Cleanly close player if currently playing lecture was deleted
  useEffect(() => {
    const handleLectureDeleted = (e: any) => {
      const deletedId = e.detail?.id;
      if (playback && playback.lectureId === deletedId) {
        onClose();
      }
    };
    window.addEventListener('lecture-deleted', handleLectureDeleted);
    return () => {
      window.removeEventListener('lecture-deleted', handleLectureDeleted);
    };
  }, [playback, onClose]);

  // Track system-level Android OS Picture-in-Picture window transitions
  const [isInNativePip, setIsInNativePip] = useState(false);
  const wasInNativePipRef = useRef(false);

  const isTestMode = activeTab === 'take-test' || activeTab === 'omr-test';
  const isBottomNavVisible = !isInsideBatch && ['home', 'batches', 'tests', 'analytics'].includes(activeTab);
  const isMinimized = playback?.isMinimized ?? true;

  const applyMinimize = useCallback(() => {
    if (isBrowserFullscreen()) {
      exitBrowserFullscreen();
    }
    onUpdatePlayback((prev) => (prev ? { ...prev, isMinimized: true } : null));
  }, [onUpdatePlayback]);

  const applyExpand = useCallback(() => {
    onUpdatePlayback((prev) => (prev ? { ...prev, isMinimized: false } : null));
  }, [onUpdatePlayback]);

  const applyClose = useCallback(() => {
    unlockOrientationPortrait().catch(() => {});
    showNativeStatusBar();
    onClose();
  }, [onClose]);

  const morph = usePlayerMorphTransition({
    isMinimized,
    isDisabled: isInNativePip || isTestMode,
    onMinimize: applyMinimize,
    onExpand: applyExpand,
    onDismiss: applyClose,
  });

  // Auto-dock to MiniPlayer if user navigates away to another main tab (Home, Batches, Tests, Analytics)
  const prevActiveTabRef = useRef(activeTab);
  useEffect(() => {
    if (prevActiveTabRef.current !== activeTab) {
      prevActiveTabRef.current = activeTab;
      if (playback && !playback.isMinimized) {
        morph.captureBeforeTransition();
        onUpdatePlayback((prev) => (prev ? { ...prev, isMinimized: true } : null));
      }
    }
  }, [activeTab, playback, onUpdatePlayback, morph]);

  // Back handler when expanded: If fullscreen, exit fullscreen first; otherwise minimize to strip (YouTube style)
  useBackHandler({
    isOpen: Boolean(playback && !playback.isMinimized),
    priority: 50,
    id: 'global_persistent_player_back',
    onBack: () => {
      if (isBrowserFullscreen()) {
        exitBrowserFullscreen();
        return;
      }
      morph.triggerMinimize(applyMinimize);
    },
  });

  // Keep native Android PiP bridge informed of active playback
  useEffect(() => {
    setNativePlaybackPlaying(Boolean(playback && playback.isPlaying));
  }, [playback?.isPlaying]);

  useEffect(() => {
    const handleNativePip = (e: any) => {
      const inPip = Boolean(e?.detail?.inPip);
      setIsInNativePip(inPip);

      if (wasInNativePipRef.current && !inPip) {
        // User tapped the expand / fullscreen button on the native Android PiP window!
        // Redirect directly to the full video player page in the app instead of staying in mini-player.
        morph.captureBeforeTransition();
        onUpdatePlayback((prev) => (prev ? { ...prev, isMinimized: false } : null));
      }
      wasInNativePipRef.current = inPip;
    };
    window.addEventListener('nativePipChanged', handleNativePip);
    return () => window.removeEventListener('nativePipChanged', handleNativePip);
  }, [onUpdatePlayback, morph]);

  const handleMinimize = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    morph.triggerMinimize(applyMinimize);
  }, [morph, applyMinimize]);

  const handleExpand = useCallback(() => {
    if (morph.shouldSuppressClick()) return;
    morph.triggerExpand(applyExpand);
  }, [morph, applyExpand]);

  // Desktop Miniplayer Controls Decay Timer (Keeps controls & bottom cloak active for 5s after play/pause/hover)
  const [isMiniControlsActive, setIsMiniControlsActive] = useState(false);
  const miniControlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastMiniTouchAtRef = useRef<number>(0);

  const showMiniControlsForDuration = useCallback((duration = 5000) => {
    setIsMiniControlsActive(true);
    if (miniControlsTimeoutRef.current) {
      clearTimeout(miniControlsTimeoutRef.current);
    }
    miniControlsTimeoutRef.current = setTimeout(() => {
      setIsMiniControlsActive(false);
      miniControlsTimeoutRef.current = null;
    }, duration);
  }, []);

  const handleTogglePlay = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    showMiniControlsForDuration(5000);

    const nextIsPlaying = !playback?.isPlaying;

    // 1. Direct synchronous postMessage to YouTube iframe for instant zero-latency playback toggle
    try {
      const iframes = document.querySelectorAll('iframe');
      iframes.forEach((ifr) => {
        if (ifr.src && (ifr.src.includes('youtube') || ifr.src.includes('youtu.be'))) {
          ifr.contentWindow?.postMessage(
            JSON.stringify({
              event: 'command',
              func: nextIsPlaying ? 'playVideo' : 'pauseVideo',
              args: [],
            }),
            '*'
          );
        }
      });
    } catch {}

    // 2. Dispatch custom event for active CloakedVideoPlayer instance
    try {
      window.dispatchEvent(
        new CustomEvent('elevate_player_toggle_play', {
          detail: { isPlaying: nextIsPlaying },
        })
      );
    } catch {}

    // 3. Update persistent state
    onUpdatePlayback((prev) => (prev ? { ...prev, isPlaying: nextIsPlaying } : null));
  }, [onUpdatePlayback, showMiniControlsForDuration, playback?.isPlaying]);

  const handleSkip10 = useCallback(
    (deltaSeconds: number, e?: React.MouseEvent) => {
      e?.stopPropagation();
      showMiniControlsForDuration(5000);
      const effectiveDur = totalDuration > 0 ? totalDuration : ((playback?.durationMinutes || 0) * 60);
      const targetSec = Math.max(0, Math.min(effectiveDur || 999999, currentPlaybackSec + deltaSeconds));
      setSeekSeconds(targetSec);
      setCurrentPlaybackSec(targetSec);
      try {
        const iframes = document.querySelectorAll('iframe');
        iframes.forEach((ifr) => {
          if (ifr.src && (ifr.src.includes('youtube') || ifr.src.includes('youtu.be'))) {
            ifr.contentWindow?.postMessage(
              JSON.stringify({
                event: 'command',
                func: 'seekTo',
                args: [targetSec, true],
              }),
              '*'
            );
          }
        });
      } catch {}
    },
    [currentPlaybackSec, totalDuration, playback, showMiniControlsForDuration]
  );

  const handlePlayStateChange = useCallback(
    (playing: boolean) => {
      onUpdatePlayback((prev) => (prev && prev.isPlaying !== playing ? { ...prev, isPlaying: playing } : prev));
    },
    [onUpdatePlayback]
  );

  const handleProgress = useCallback(
    (sec: number, total: number) => {
      setCurrentPlaybackSec(sec);
      if (total > 0) setTotalDuration(total);
      if (playback?.lectureId) {
        updateWatchProgress(playback.lectureId, sec, total);
      }
    },
    [playback?.lectureId, updateWatchProgress]
  );

  const handleClose = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    unlockOrientationPortrait().catch(() => {});
    showNativeStatusBar();
    onClose();
  }, [onClose]);

  const handleCreateNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInputText.trim() || !playback) return;
    addPersonalNote({
      lectureId: playback.lectureId,
      seconds: 0,
      text: noteInputText.trim(),
    });
    setNoteInputText('');
  };

  // Current active lecture reference from local course catalog or overall lectures list
  const currentLecture = useMemo(() => {
    if (!playback) return null;
    return lectures.find((l) => l.id === playback.lectureId) || null;
  }, [lectures, playback?.lectureId]);

  const activeChapterId = playback?.chapterId || currentLecture?.chapterId || null;
  const isAdminViewer = effectiveUser?.role === 'admin' || isMasterUser(auth.currentUser);
  const archivedLiveClassId = isAdminViewer ? (currentLecture?.sourceLiveClassId || null) : null;
  const attachedNotes = useMemo(() => currentLecture?.pdfNotes || [], [currentLecture]);
  const [isAttachedNoteOpen, setIsAttachedNoteOpen] = useState(false);

  useEffect(() => {
    setShowArchivedLiveChat(false);
    setIsAttachedNoteOpen(false);
  }, [playback?.lectureId]);

  // Lectures strictly within the same chapter folder & same batch (never cross-chapter or cross-batch)
  const chapterLectures = useMemo(() => {
    if (!playback) return [];
    const sameBatch = lectures.filter((l) => l.batchId === playback.batchId);
    if (activeChapterId) {
      return sameBatch.filter((l) => l.chapterId === activeChapterId);
    }
    return sameBatch.filter((l) => !l.chapterId);
  }, [lectures, playback, activeChapterId]);

  const currentPlaylistIndex = useMemo(() => {
    if (!playback?.lectureId) return -1;
    return chapterLectures.findIndex((l) => l.id === playback.lectureId);
  }, [chapterLectures, playback?.lectureId]);

  const {
    visibleItems: visiblePlaylistLectures,
    hasMore: hasMorePlaylistLectures,
    sentinelRef: playlistSentinelRef,
  } = useLazyList(chapterLectures, {
    initialCount: 12,
    step: 12,
    resetKey: `${playback?.batchId || ''}:${activeChapterId || ''}`,
    minVisibleIndex: currentPlaylistIndex,
  });

  // Fail-safe robust active lecture title resolution (never blank/hidden)
  const activeLectureTitle = useMemo(() => {
    const fromPlayback = (playback?.lectureTitle || '').trim();
    if (fromPlayback) return fromPlayback;
    const fromCur = (
      currentLecture?.title ||
      (currentLecture as any)?.lectureTitle ||
      (currentLecture as any)?.name ||
      ''
    ).trim();
    if (fromCur) return fromCur;
    const fromRawPlayback = (
      (playback as any)?.title ||
      (playback as any)?.name ||
      ''
    ).trim();
    if (fromRawPlayback) return fromRawPlayback;
    return 'Video Lecture';
  }, [playback?.lectureTitle, currentLecture, (playback as any)?.title, (playback as any)?.name]);

  // Real active lecture description (returns empty string if omitted/null so Lecture Overview hides cleanly)
  const activeLectureDescription = useMemo(() => {
    const fromPlayback = (playback?.lectureDescription || '').trim();
    if (fromPlayback) return fromPlayback;
    const fromCur = (
      currentLecture?.description ||
      (currentLecture as any)?.lectureDescription ||
      ''
    ).trim();
    return fromCur;
  }, [playback?.lectureDescription, currentLecture]);

  // Fail-safe active batch title resolution
  const activeBatchTitle = useMemo(() => {
    const fromPlayback = (playback?.batchTitle || '').trim();
    if (fromPlayback) return fromPlayback;
    const fromBatch = batches.find((b) => b.id === playback?.batchId)?.title?.trim();
    if (fromBatch) return fromBatch;
    return 'Course Batch';
  }, [playback?.batchTitle, playback?.batchId, batches]);

  // Active chapter/folder lookup
  const activeChapter = useMemo(() => {
    if (activeChapterId) {
      return chapters.find((c) => c.id === activeChapterId) || null;
    }
    return null;
  }, [activeChapterId, chapters]);

  // Fail-safe active chapter / folder name resolution (fallbacks to batch title if no folder)
  const activeFolderTitle = useMemo(() => {
    const fromChapter = (activeChapter?.title || '').trim();
    if (fromChapter) return fromChapter;
    return activeBatchTitle;
  }, [activeChapter?.title, activeBatchTitle]);

  const currentLectureNotes = useMemo(() => {
    if (!playback) return [];
    return personalNotes.filter((n) => n.lectureId === playback.lectureId);
  }, [personalNotes, playback]);

  const switchLecture = (lec: Lecture) => {
    if (!playback) return;
    const resolvedTitle = (
      lec.title ||
      (lec as any)?.lectureTitle ||
      (lec as any)?.name ||
      'Video Lecture'
    ).toString().trim() || 'Video Lecture';
    const resolvedDescription = (
      lec.description ||
      (lec as any)?.lectureDescription ||
      ''
    ).toString().trim();

    onUpdatePlayback((prev) =>
      prev
        ? {
            ...prev,
            lectureId: lec.id,
            lectureTitle: resolvedTitle,
            lectureDescription: resolvedDescription,
            chapterId: lec.chapterId ?? null,
            encryptedVideoId: lec.encryptedVideoId,
            thumbnailUrl: lec.thumbnailUrl,
            durationMinutes: lec.durationMinutes,
            milestones: lec.milestones || [],
            isPlaying: true,
          }
        : null
    );
    setSeekSeconds(0);
    setCurrentPlaybackSec(0);
  };

  // Lock window/body/html scrolling when full persistent player is open on mobile to eliminate any overscroll lift
  useEffect(() => {
    if (!playback || isMinimized || isInNativePip) {
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
      return;
    }
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [playback, isMinimized, isInNativePip]);

  if (!playback) return null;

  return (
    <>
      {/* Mobile & Tablet Status Bar Background Guard (Ensures seamless plain top area) */}
      {!isMinimized && !isInNativePip && (
        <div
          className={`fixed top-0 inset-x-0 h-[var(--android-status-bar-height,env(safe-area-inset-top,0px))] bg-white dark:bg-[#0b0c10] z-50 pointer-events-none transition-colors ${
            isNativeAndroid() ? 'block' : 'md:hidden'
          }`}
        />
      )}
      <div
        id="global-persistent-player-host"
        ref={morph.hostRef}
        {...(isMinimized && !isInNativePip ? morph.dragHandlers : {})}
        className={
          isInNativePip
            ? 'is-native-pip fixed inset-0 w-full h-full z-[99999] bg-black overflow-hidden flex items-center justify-center p-0 m-0'
            : isMinimized
            ? `is-minimized fixed right-3 sm:right-5 md:right-6 ${
                isBottomNavVisible
                  ? 'bottom-[calc(72px+env(safe-area-inset-bottom,0px))] md:bottom-5'
                  : 'bottom-[calc(16px+env(safe-area-inset-bottom,0px))] md:bottom-5'
              } w-[280px] xs:w-[300px] sm:w-[340px] md:w-[380px] z-50 bg-[#16181d] text-white rounded-2xl md:rounded-3xl shadow-2xl ring-1 ring-black/10 dark:ring-white/10 border-0 border-none p-0 select-none overflow-hidden touch-none cursor-pointer ${
                !isTestMode ? 'flex flex-col' : 'hidden'
              }`
            : `is-expanded fixed inset-x-0 bottom-0 w-full ${
                isNativeAndroid()
                  ? 'top-0 pt-[var(--android-status-bar-height,env(safe-area-inset-top,0px))] lg:gap-5 xl:gap-6 px-0 lg:px-4 xl:px-6'
                  : 'top-[var(--android-status-bar-height,env(safe-area-inset-top,0px))] md:top-[3.875rem] md:h-[calc(100dvh-3.875rem)] pt-0 md:pt-4 lg:gap-6 xl:gap-8 px-0 lg:px-8 xl:px-10'
              } z-[48] bg-white dark:bg-[#0b0c10] flex flex-col lg:grid lg:grid-cols-12 lg:grid-rows-[max-content_minmax(max-content,1fr)] items-start overflow-hidden lg:overflow-y-auto pb-0 overscroll-contain select-text`
        }
      onClick={isMinimized && !isInNativePip ? handleExpand : undefined}
    >
      {/* 1. THE PERSISTENT VIDEO PLAYER FRAME (NEVER UNMOUNTS — GPU FLIP & SWIPE MORPH TARGET) */}
      <div
        ref={morph.videoStageRef}
        {...(!isMinimized && !isInNativePip ? morph.dragHandlers : {})}
        style={!isMinimized && !isInNativePip ? { touchAction: 'pan-x' } : undefined}
        className={
          isInNativePip
            ? 'w-full h-full bg-black flex items-center justify-center p-0 m-0 overflow-hidden'
            : isMinimized
            ? 'w-full aspect-video shrink-0 rounded-t-2xl md:rounded-t-3xl overflow-hidden relative bg-black group/minivid'
            : `w-full aspect-video bg-black rounded-none lg:rounded-3xl shadow-none lg:shadow-xl overflow-x-clip overflow-y-visible lg:overflow-hidden group relative z-10 min-w-0 ${
                isNativeAndroid() ? 'lg:col-span-8' : 'lg:col-span-7 xl:col-span-8'
              } lg:col-start-1 lg:row-start-1`
        }
      >
        <div
          className={`w-full h-full relative flex items-center justify-center bg-black ${
            isMinimized || isInNativePip ? 'overflow-hidden' : 'overflow-x-clip overflow-y-visible lg:overflow-hidden'
          }`}
        >
          {/* In-App Floating PiP Player Controls Overlay (Unified Mobile, Tablet & Desktop) */}
          {isMinimized && !isInNativePip && (
            <div
              className={`absolute inset-0 z-30 transition-opacity duration-200 pointer-events-auto select-none ${
                !playback.isPlaying || isMiniControlsActive
                  ? 'opacity-100'
                  : 'opacity-0 group-hover/minivid:opacity-100'
              }`}
              onMouseEnter={() => showMiniControlsForDuration(5000)}
              onTouchStart={() => showMiniControlsForDuration(5000)}
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePlay(e);
              }}
            >
              {/* Top Row: Expand, External OS PiP, Close buttons */}
              <div
                className="absolute top-0 inset-x-0 h-14 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-start justify-between px-2.5 pt-2 z-10"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  id="pip-expand-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleExpand();
                  }}
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/60 hover:bg-black/80 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md"
                  title="Expand to Full Video"
                  aria-label="Expand to Full Video"
                >
                  <Maximize2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
                <div className="flex items-center gap-1.5">
                  {isNativeAndroid() && (
                    <button
                      type="button"
                      id="pip-external-os-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        enterNativePip();
                      }}
                      className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/60 hover:bg-black/80 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md"
                      title="Float on Android Home Screen (OS PiP)"
                      aria-label="Float on Android Home Screen"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    id="pip-close-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleClose(e);
                    }}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/60 hover:bg-rose-600 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md"
                    title="Close Video"
                    aria-label="Close Video"
                  >
                    <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </button>
                </div>
              </div>

              {/* Center Controls: 10s Rewind | Big Play/Pause | 10s Skip */}
              <div className="absolute inset-0 flex items-center justify-center gap-3 sm:gap-5 pointer-events-none z-20">
                <button
                  type="button"
                  onClick={(e) => handleSkip10(-10, e)}
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/60 hover:bg-black/80 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md pointer-events-auto"
                  title="Rewind 10s"
                  aria-label="Rewind 10s"
                >
                  <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>

                <button
                  type="button"
                  id="pip-play-btn"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (Date.now() - lastMiniTouchAtRef.current < 900) return;
                    handleTogglePlay(e);
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    lastMiniTouchAtRef.current = Date.now();
                  }}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    lastMiniTouchAtRef.current = Date.now();
                    handleTogglePlay();
                  }}
                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-zinc-950/95 hover:bg-zinc-900 active:scale-95 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-[0_8px_24px_rgba(0,0,0,0.85)] pointer-events-auto select-none"
                  title={playback.isPlaying ? 'Pause' : 'Play'}
                  aria-label={playback.isPlaying ? 'Pause' : 'Play'}
                >
                  {playback.isPlaying ? (
                    <Pause className="w-5 h-5 sm:w-6 sm:h-6 fill-current" />
                  ) : (
                    <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={(e) => handleSkip10(10, e)}
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/60 hover:bg-black/80 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md pointer-events-auto"
                  title="Skip 10s"
                  aria-label="Skip 10s"
                >
                  <RotateCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              </div>

              {/* Bottom Row: Duration Text */}
              <div
                className="absolute bottom-0 inset-x-0 h-10 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex items-end justify-between px-3 pb-1.5 z-10 select-none"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="text-white text-[10.5px] font-mono font-medium drop-shadow relative z-10">
                  {formatDuration(currentPlaybackSec)} / {formatDuration(totalDuration > 0 ? totalDuration : ((playback.durationMinutes || 0) * 60))}
                </span>
              </div>
            </div>
          )}

          <CloakedVideoPlayer
            encryptedVideoId={playback.encryptedVideoId}
            title={activeLectureTitle}
            user={effectiveUser}
            batchId={playback.batchId}
            lectureId={playback.lectureId}
            isGuestAllowed={isUserAllowed}
            seekToSeconds={seekSeconds}
            milestones={playback.milestones || []}
            thumbnailUrl={playback.thumbnailUrl}
            isMini={isMinimized}
            autoPlay={true}
            isPlayingProp={playback.isPlaying}
            onPlayStateChange={handlePlayStateChange}
            onProgress={handleProgress}
            onMinimize={handleMinimize}
          />
        </div>
      </div>

      {/* 2. In Minimized View: Unified PiP Bottom Metadata Card & GPU Scale Progress Bar */}
      {isMinimized && !isInNativePip && (
        <div
          ref={morph.miniStripRef}
          className="px-3 py-2.5 sm:px-3.5 sm:py-2.5 flex items-center justify-between gap-2.5 bg-white dark:bg-[#1a1c22] cursor-pointer relative"
          onClick={handleExpand}
        >
          <div className="min-w-0 flex-1">
            <h4 className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-zinc-100 truncate leading-snug tracking-tight">
              {activeLectureTitle}
            </h4>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
              <span className="truncate max-w-[120px] sm:max-w-[180px] font-medium">{activeBatchTitle}</span>
              <span className="text-slate-300 dark:text-zinc-600 font-bold">•</span>
              <span className="font-mono font-semibold text-[10px] text-slate-600 dark:text-zinc-400">
                {formatDuration(currentPlaybackSec)} / {formatDuration(totalDuration > 0 ? totalDuration : ((playback.durationMinutes || 0) * 60))}
              </span>
            </div>
          </div>
          <button
            type="button"
            id="pip-bottom-expand-chevron-btn"
            onClick={(e) => {
              e.stopPropagation();
              handleExpand();
            }}
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 border-none bg-transparent cursor-pointer transition active:scale-90 shrink-0"
            title="Expand to Full Video"
            aria-label="Expand to Full Video"
          >
            <ChevronUp className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[2.2]" />
          </button>

          {/* Embedded linear progress bar (compositor-only transform: scaleX) */}
          <div className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-slate-200 dark:bg-zinc-800 overflow-hidden pointer-events-none">
            <div
              className="w-full h-full bg-[#0b57d0] dark:bg-[#a8c7fa] origin-left transition-transform duration-200 ease-linear"
              style={{
                transform: `scaleX(${(() => {
                  const effectiveDur = totalDuration > 0 ? totalDuration : ((playback.durationMinutes || 0) * 60);
                  return effectiveDur > 0 ? Math.min(1, Math.max(0, currentPlaybackSec / effectiveDur)) : 0;
                })()})`,
              }}
            />
          </div>
        </div>
      )}

      {/* 3. In Expanded View: Mobile Scrollable Body / Desktop Grid Placement */}
      {!isMinimized && !isInNativePip && (
        <div 
          className="flex-1 min-h-0 w-full overflow-y-auto overscroll-contain lg:overflow-visible lg:contents space-y-4 lg:space-y-0 px-3.5 sm:px-6 lg:px-0 pt-0 pb-[max(1rem,env(safe-area-inset-bottom,0px))] lg:py-0"
          style={{ overscrollBehavior: 'contain', overscrollBehaviorY: 'contain' }}
        >
          {/* Main/Left Column: Title, Badges & Overview */}
          <div
            ref={morph.sheetRef}
            className={`space-y-3.5 ${
              isNativeAndroid() ? 'lg:col-span-8' : 'lg:col-span-7 xl:col-span-8'
            } lg:col-start-1 lg:row-start-2 w-full min-w-0 lg:pr-1 pt-4 lg:pt-1.5 pb-0 lg:pb-8`}
          >
            {/* Title row */}
            <div className="space-y-2.5 pt-1 sm:pt-2">
              <h1 className="text-lg sm:text-xl md:text-2xl font-bold text-slate-900 dark:text-zinc-100 leading-snug tracking-tight break-words min-w-0">
                {activeLectureTitle}
              </h1>

              {/* Badges: Chapter/Folder, Lecture Position (Out of), and Duration (Timeline) */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-1 border-0">
                <div className="flex items-center flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100/90 dark:bg-[#1e2024] text-[#0b57d0] dark:text-[#a8c7fa] text-xs font-bold border-0" title={activeChapter ? `Chapter: ${activeFolderTitle}` : `Batch: ${activeFolderTitle}`}>
                    {activeChapter ? <Folder className="w-3.5 h-3.5" /> : <BookOpen className="w-3.5 h-3.5" />}
                    <span className="truncate max-w-[240px]">{activeFolderTitle}</span>
                  </span>
                  {chapterLectures.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100/90 dark:bg-[#1e2024] text-slate-600 dark:text-zinc-400 text-xs font-medium border-0">
                      <ListVideo className="w-3.5 h-3.5" />
                      <span>Lecture {Math.max(1, chapterLectures.findIndex(l => l.id === playback.lectureId) + 1)} of {chapterLectures.length}</span>
                    </span>
                  )}
                  {attachedNotes.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setIsAttachedNoteOpen(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#d3e3fd]/80 hover:bg-[#d3e3fd] active:scale-95 dark:bg-[#004a77]/60 dark:hover:bg-[#004a77] text-[#041e49] dark:text-[#c2e7ff] text-xs font-bold border-0 cursor-pointer transition-all"
                      title={attachedNotes.length === 1 ? `Open ${attachedNotes[0].title}` : `Open ${attachedNotes.length} attached notes`}
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      <span>Notes</span>
                    </button>
                  ) : (totalDuration > 0 || Boolean(playback.durationMinutes)) ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100/90 dark:bg-[#1e2024] text-slate-700 dark:text-zinc-300 text-xs font-semibold border-0">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {totalDuration > 0
                          ? formatDuration(totalDuration)
                          : `${playback.durationMinutes} mins`}
                      </span>
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            {/* YouTube-style Description Section (Plain flat surface on white) */}
            {(Boolean(activeLectureDescription) || (playback.milestones && playback.milestones.length > 0)) && (
            <div className="bg-slate-50/90 dark:bg-[#1e2024] rounded-2xl p-4 sm:p-5 space-y-3 border-0 w-full min-w-0">
              <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-zinc-400">
                <span className="uppercase tracking-wider text-[11px] font-bold">Lecture Overview</span>
                <span className="text-[11px] font-medium opacity-80 truncate max-w-[220px]">{activeBatchTitle}</span>
              </div>
              {activeLectureDescription && (
                <p className="text-xs sm:text-[13px] text-slate-700 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap break-words">
                  {activeLectureDescription}
                </p>
              )}

              {playback.milestones && playback.milestones.length > 0 && (
                <div className={activeLectureDescription ? 'pt-3 border-t border-slate-100 dark:border-zinc-800' : ''}>
                  <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-2 uppercase tracking-wider">
                    Chapters & Milestones
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {playback.milestones.map((m, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setSeekSeconds(m.seconds)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 hover:bg-blue-50 dark:bg-zinc-800 dark:hover:bg-blue-950/50 text-[11px] font-semibold text-slate-800 dark:text-zinc-200 border-0 cursor-pointer transition active:scale-95"
                      >
                        <span className="font-mono text-[#0b57d0] dark:text-[#a8c7fa] font-bold">{formatDuration(m.seconds)}</span>
                        <span className="truncate max-w-[180px]">{m.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            )}
          </div>

          {/* Right/Secondary Column (More in this Chapter) */}
          <div
            ref={morph.secondarySheetRef}
            className={`${
              isNativeAndroid()
                ? 'lg:col-span-4 lg:col-start-9'
                : 'lg:col-span-5 xl:col-span-4 lg:col-start-8 xl:col-start-9'
            } lg:row-start-1 lg:row-span-2 w-full min-w-0 lg:relative lg:h-full lg:min-h-0`}
          >
            <div className="w-full min-w-0 lg:absolute lg:inset-0 lg:flex lg:flex-col lg:overflow-hidden">
          {/* Plain White Chapter Playlist Queue / Admin Archived Live Chat */}
          {(chapterLectures.length > 0 || Boolean(archivedLiveClassId)) && (
            <div
              className={`bg-white dark:bg-[#0b0c10] ${
                showArchivedLiveChat && archivedLiveClassId
                  ? 'lg:bg-white lg:dark:bg-[#1e2028] lg:rounded-3xl lg:shadow-sm lg:overflow-hidden lg:pt-3 lg:px-2.5 lg:pb-2 lg:h-[calc(100vh-5.5rem)] lg:max-h-full'
                  : 'lg:bg-transparent lg:dark:bg-transparent lg:rounded-none lg:shadow-none lg:pt-1 lg:px-0 lg:pb-0 lg:flex-1 lg:min-h-0'
              } rounded-none shadow-none pt-2 sm:pt-1 flex flex-col w-full min-w-0`}
            >
              <div className="max-lg:sticky max-lg:top-0 max-lg:z-10 max-lg:bg-white max-lg:dark:bg-[#0b0c10] lg:bg-transparent flex items-center justify-between gap-2 -mx-3.5 px-3.5 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-2 py-2.5 lg:py-1 lg:pb-2.5 shrink-0">
                <div className="flex items-center space-x-2 min-w-0">
                  {showArchivedLiveChat && archivedLiveClassId ? (
                    <>
                      <MessageSquare className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">
                        Live Chat
                      </h3>
                    </>
                  ) : (
                    <>
                      <ListVideo className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 truncate">
                        More in this Chapter
                      </h3>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {archivedLiveClassId && (
                    <button
                      type="button"
                      onClick={() => setShowArchivedLiveChat((prev) => !prev)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border-none outline-none cursor-pointer transition ${
                        showArchivedLiveChat
                          ? 'bg-[#0b57d0] text-white'
                          : 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-zinc-200 hover:bg-slate-200 dark:hover:bg-white/15'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{showArchivedLiveChat ? 'Videos' : 'Live Chat'}</span>
                    </button>
                  )}
                  {!(showArchivedLiveChat && archivedLiveClassId) && chapterLectures.length > 0 && (
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 shrink-0">
                      {chapterLectures.length} {chapterLectures.length === 1 ? 'Lecture' : 'Lectures'}
                    </span>
                  )}
                </div>
              </div>

              {showArchivedLiveChat && archivedLiveClassId ? (
                <LiveChatReplayPanel
                  liveClassId={archivedLiveClassId}
                  currentPlaybackSec={currentPlaybackSec}
                  onSeekSeconds={(sec) => setSeekSeconds(sec)}
                />
              ) : (
              <div className="space-y-1 bg-transparent pr-0.5 lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pr-1 pb-0 lg:pb-8">
                {visiblePlaylistLectures.map((lec, lecIdx) => {
                  const isCurrent = lec.id === playback.lectureId;
                  return (
                    <div
                      key={lec.id}
                      onClick={() => {
                        if (!isCurrent) switchLecture(lec);
                      }}
                      className={`group cursor-pointer transition-colors p-2.5 sm:p-3 rounded-2xl flex flex-row items-center justify-between gap-3 sm:gap-3.5 relative min-w-0 ${
                        lecIdx >= 8 ? 'virtual-item-render' : ''
                      } ${
                        isCurrent
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'bg-transparent hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {/* 16:9 Thumbnail matching Batches folder style */}
                        <div className="relative w-36 sm:w-40 aspect-video shrink-0 rounded-xl sm:rounded-2xl overflow-hidden bg-slate-900/10 dark:bg-black/30 shadow-xs">
                          <img
                            src={getLectureThumbnailUrl(lec)}
                            alt={lec.title}
                            loading={lecIdx >= 4 ? 'lazy' : 'eager'}
                            decoding="async"
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              const target = e.currentTarget as HTMLImageElement;
                              if (target.src.includes('i.ytimg.com')) {
                                target.src = target.src.replace('i.ytimg.com', 'img.youtube.com');
                              } else if (!target.src.includes('default-course-banner.png')) {
                                target.src = '/assets/default-course-banner.png';
                              }
                            }}
                          />
                          {isCurrent ? (
                            <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                              <div className="w-7 h-7 rounded-full bg-[#0b57d0] text-white flex items-center justify-center shadow-md">
                                <Play className="w-3 h-3 fill-current ml-0.5" />
                              </div>
                            </div>
                          ) : (
                            <>
                              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-black/80 tabular-nums text-[8.5px] sm:text-[9.5px] text-white font-bold shadow-xs">
                                {(() => {
                                  const sec = lec.durationSeconds || watchProgress[lec.id]?.totalSeconds || 0;
                                  if (sec > 0) return formatDuration(sec);
                                  return lec.durationMinutes ? `${lec.durationMinutes}:00` : '15:00';
                                })()}
                              </span>
                              <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition duration-200 bg-black/30">
                                <div className="w-7 h-7 rounded-full bg-[#0b57d0] text-white flex items-center justify-center shadow-md">
                                  <Play className="w-3 h-3 fill-current ml-0.5" />
                                </div>
                              </div>
                            </>
                          )}
                        </div>

                        {/* Lecture Meta & Title matching Batches folder style */}
                        <div className="min-w-0 flex-1 py-0.5">
                          {isCurrent && (
                            <span className="text-[10px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] tracking-wider uppercase block mb-0.5">
                              Playing
                            </span>
                          )}
                          <h4
                            className={`text-sm sm:text-[14.5px] font-semibold transition break-words line-clamp-2 leading-snug ${
                              isCurrent
                                ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                                : 'text-[#1f1f1f] dark:text-[#e3e3e3] group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa]'
                            }`}
                            title={lec.title}
                          >
                            {lec.title}
                          </h4>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400 font-medium line-clamp-1 mt-0.5">
                            {lec.description || playback.batchTitle}
                          </p>
                        </div>
                      </div>

                      {!isCurrent && (
                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b57d0] group-hover:translate-x-0.5 transition shrink-0" />
                      )}
                    </div>
                  );
                })}
                {hasMorePlaylistLectures && <div ref={playlistSentinelRef} className="h-8 w-full" aria-hidden="true" />}
              </div>
              )}
            </div>
          )}
            </div>
        </div>
      </div>
      )}
    </div>

    {attachedNotes.length > 0 && (
      <GoogleDriveFileViewerModal
        isOpen={isAttachedNoteOpen}
        items={attachedNotes.map((n): DriveViewerItem => ({
          id: n.id,
          title: n.title || 'Attached Notes',
          url: n.fileUrl || n.url || '',
          fileUrl: n.fileUrl || n.url || '',
          previewImageUrl: n.previewImageUrl,
          type: isImageFile({ fileName: n.title, fileUrl: deobfuscateDocumentSource(n.fileUrl || n.url || '') }) ? 'image' : 'pdf',
          subtitle: activeFolderTitle || activeBatchTitle || 'Lecture Notes',
          uploadedAt: n.createdAt,
        }))}
        initialIndex={0}
        onClose={() => setIsAttachedNoteOpen(false)}
        publicOnly={true}
      />
    )}
    </>
  );
};
