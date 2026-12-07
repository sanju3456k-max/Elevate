import React, { useEffect, useRef, useState, useCallback } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { APP_BRAND } from '../../../config/appBrand';
import { secureStorage } from '../../../lib/secureStorage';
import {
  Play,
  Pause,
  FastForward,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Gauge,
  ShieldAlert,
  AlertTriangle,
  Lock,
  SlidersHorizontal,
  Check,
  Flag,
  Settings,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  MessageSquare,
} from 'lucide-react';
import { deobfuscateVideoKey, decryptLiveVideoPayload, extractYouTubeId, formatDuration, getLectureThumbnailUrl, initDevToolsDetector, initFocusLossProtector } from '../../../lms/security';
import { requestPlaybackToken } from '../../../lms/playbackTokenService';
import { useApp } from '../../../lms/LmsContext';
import { useBackHandler, isBrowserFullscreen, exitBrowserFullscreen } from '../../../hooks/useBackNavigation';
import { enterNativePip, setNativePlaybackPlaying, isNativeAndroid, hideNativeStatusBar, showNativeStatusBar, lockOrientationLandscape, unlockOrientationPortrait, triggerLightHaptic } from '../../../lib/nativeHardwareBridge';
import type { User, TimelineMilestone, PlaybackSessionToken } from '../../../lms/types';

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

interface CloakedVideoPlayerProps {
  encryptedVideoId: string;
  title: string;
  user: User;
  batchId?: string;
  lectureId?: string;
  isGuestAllowed?: boolean;
  seekToSeconds?: number | null;
  milestones?: TimelineMilestone[];
  onProgress?: (seconds: number, totalSeconds: number) => void;
  onComplete?: () => void;
  thumbnailUrl?: string;
  posterUrl?: string;
  isMini?: boolean;
  autoPlay?: boolean;
  isPlayingProp?: boolean;
  onPlayStateChange?: (isPlaying: boolean) => void;
  onMinimize?: () => void;
  isLive?: boolean;
  externalFullscreenContainerRef?: React.RefObject<HTMLDivElement | null>;
  onFullscreenChange?: (isFs: boolean) => void;
  isChatOpen?: boolean;
  onToggleChat?: () => void;
}

export interface QualityOption {
  label: string;
  value: string;
  badge?: string;
}

const QUALITY_OPTIONS: QualityOption[] = [
  { label: 'Auto (Best Quality)', value: 'default', badge: 'Auto' },
  { label: '2160p 4K', value: 'hd2160', badge: '4K' },
  { label: '1440p 2K', value: 'hd1440', badge: '1440p' },
  { label: '1080p HD', value: 'hd1080', badge: '1080p' },
  { label: '720p HD', value: 'hd720', badge: '720p' },
  { label: '480p', value: 'large', badge: '480p' },
  { label: '360p', value: 'medium', badge: '360p' },
  { label: '240p', value: 'small', badge: '240p' },
  { label: '144p', value: 'tiny', badge: '144p' },
];

const QUALITY_CODE_TO_LABEL: Record<string, string> = {
  highres: '1080p HD',
  hd2160: '4K HD',
  hd1440: '1440p HD',
  hd1080: '1080p HD',
  hd720: '720p HD',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
  default: 'Auto',
};

const IS_IOS_DEVICE =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

// Global single-player coordinator: guarantees at most ONE CloakedVideoPlayer plays at any time across the entire app
const activePlayerRegistry = new Map<string, () => void>();
let currentActivePlayerInstanceId: string | null = null;

function claimGlobalActivePlayer(instanceId: string) {
  if (currentActivePlayerInstanceId && currentActivePlayerInstanceId !== instanceId) {
    const pausePrevious = activePlayerRegistry.get(currentActivePlayerInstanceId);
    if (pausePrevious) {
      try {
        pausePrevious();
      } catch {}
    }
  }
  currentActivePlayerInstanceId = instanceId;
}

function releaseGlobalActivePlayer(instanceId: string) {
  activePlayerRegistry.delete(instanceId);
  if (currentActivePlayerInstanceId === instanceId) {
    currentActivePlayerInstanceId = null;
  }
}

export const CloakedVideoPlayer: React.FC<CloakedVideoPlayerProps> = ({
  encryptedVideoId,
  title,
  user,
  batchId = 'batch-01',
  lectureId = 'lec-01',
  isGuestAllowed = false,
  seekToSeconds,
  milestones = [],
  onProgress,
  onComplete,
  thumbnailUrl,
  posterUrl,
  isMini = false,
  autoPlay = false,
  isPlayingProp,
  onPlayStateChange,
  onMinimize,
  isLive = false,
  externalFullscreenContainerRef,
  onFullscreenChange,
  isChatOpen = true,
  onToggleChat,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const playerContainerId = useRef(`yt-player-${Math.random().toString(36).substring(2, 9)}`);

  // Register this player instance with the global single-player coordinator
  useEffect(() => {
    const instanceId = playerContainerId.current;
    activePlayerRegistry.set(instanceId, () => {
      try {
        if (playerRef.current && typeof playerRef.current.pauseVideo === 'function') {
          playerRef.current.pauseVideo();
        }
      } catch {}
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsBufferingOrStarting(false);
      onPlayStateChangeRef.current?.(false);
    });
    return () => {
      releaseGlobalActivePlayer(instanceId);
    };
  }, []);

  // 1. Ephemeral Playback Token & Batch Access Verification State
  const [authStatus, setAuthStatus] = useState<'verifying' | 'authorized' | 'denied'>('verifying');
  const [playbackToken, setPlaybackToken] = useState<PlaybackSessionToken | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // 2. Active DevTools / Screen Inspection Detection State
  const [isDevToolsOpen, setIsDevToolsOpen] = useState(false);

  // Security Context & Focus-Loss (Snipping Tool / Background Window) Protection
  const { securitySettings } = useApp();
  const [isWindowObscured, setIsWindowObscured] = useState(false);

  useEffect(() => {
    if (!securitySettings?.enableDrmScreenProtection) {
      setIsWindowObscured(false);
      return;
    }
    const cleanup = initFocusLossProtector((obscured) => {
      setIsWindowObscured(obscured);
    });
    return cleanup;
  }, [securitySettings?.enableDrmScreenProtection]);

  // Anti-Inspection & Anti-Proxy/VPN Protection (Blocks HTTP Toolkit, Charles Proxy & packet sniffers)
  const [isProxyVpnDetected, setIsProxyVpnDetected] = useState(false);

  // 3. Playback lifecycle states & Cloaking Curtain
  const [hasEverPlayed, setHasEverPlayed] = useState(false);
  const [isBufferingOrStarting, setIsBufferingOrStarting] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(100);
  const [isMuted, setIsMuted] = useState(false);
  const [isVolumeSliderOpen, setIsVolumeSliderOpen] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isControlsVisible, setIsControlsVisible] = useState(true);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [isLiveStopped, setIsLiveStopped] = useState(false);

  // 4. Dynamic Moving DRM Watermark Coordinates (drift every 7s)
  const [watermarkPos, setWatermarkPos] = useState({ top: 22, left: 18 });
  
  // Options (Settings) Menu State: Unified Quality, Speed & Captions
  const [optionsMenuOpen, setOptionsMenuOpen] = useState(false);
  const [optionsView, setOptionsView] = useState<'main' | 'speed' | 'quality'>('main');
  const [currentQuality, setCurrentQuality] = useState<string>(() => {
    try {
      return secureStorage.getItem('elevate_video_quality') || '1080p HD';
    } catch {
      return '1080p HD';
    }
  });
  const [availableQualityLevels, setAvailableQualityLevels] = useState<string[]>([]);

  useEffect(() => {
    setAvailableQualityLevels([]);
  }, [encryptedVideoId]);

  const visibleQualityOptions = React.useMemo(() => {
    if (!availableQualityLevels || availableQualityLevels.length === 0) {
      // Never show 4K/2K unless YouTube explicitly reports them for the active video
      return QUALITY_OPTIONS.filter((q) => q.value !== 'hd2160' && q.value !== 'hd1440');
    }
    const levelSet = new Set(availableQualityLevels);
    return QUALITY_OPTIONS.filter((q) => q.value === 'default' || levelSet.has(q.value));
  }, [availableQualityLevels]);

  // If saved quality exceeds what the current video actually supports, fall back to highest available
  useEffect(() => {
    if (!availableQualityLevels || availableQualityLevels.length === 0) return;
    const levelSet = new Set(availableQualityLevels);
    const selectedObj = QUALITY_OPTIONS.find((o) => o.label === currentQuality);
    if (selectedObj && selectedObj.value !== 'default' && !levelSet.has(selectedObj.value)) {
      const bestAvailable = QUALITY_OPTIONS.find((o) => o.value !== 'default' && levelSet.has(o.value));
      const fallbackLabel = bestAvailable ? bestAvailable.label : 'Auto (Best Quality)';
      setCurrentQuality(fallbackLabel);
      selectedQualityRef.current = fallbackLabel;
    }
  }, [availableQualityLevels, currentQuality]);
  const [captionsEnabled, setCaptionsEnabled] = useState(false);
  const captionsEnabledRef = useRef(false);
  captionsEnabledRef.current = captionsEnabled;
  const [securityNotice, setSecurityNotice] = useState<string | null>(null);

  // Double-tap seek gesture state (10s Rewind/Forward)
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' }>({ time: 0, side: 'left' });

  // Native Android PiP (Picture-in-Picture) state & bridge
  const [isInNativePip, setIsInNativePip] = useState(false);

  useEffect(() => {
    setNativePlaybackPlaying(isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    const handler = (e: any) => {
      const inPip = Boolean(e?.detail?.inPip);
      setIsInNativePip(inPip);
      if (inPip) {
        document.body.classList.add('in-native-pip');
      } else {
        document.body.classList.remove('in-native-pip');
      }
    };
    window.addEventListener('nativePipChanged', handler);
    return () => {
      window.removeEventListener('nativePipChanged', handler);
      document.body.classList.remove('in-native-pip');
      setNativePlaybackPlaying(false);
    };
  }, []);
  const tapTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastBackdropClickRef = useRef<number>(0);
  const [seekFeedback, setSeekFeedback] = useState<{ side: 'left' | 'right'; seconds: number } | null>(null);
  const seekFeedbackTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const seekFeedbackRef = useRef(false);
  const lastSeekEndTimeRef = useRef(0);

  // Hold-to-2X Speed Gesture State & Refs (3s tag auto-hide + drag-down lock + hold-drag-up restore 1x)
  const [is2xSpeedActive, setIs2xSpeedActive] = useState(false);
  const is2xSpeedActiveRef = useRef(false);
  is2xSpeedActiveRef.current = is2xSpeedActive;
  const [is2xTagVisible, setIs2xTagVisible] = useState(false);
  const [is2xLocked, setIs2xLocked] = useState(false);
  const is2xLockedRef = useRef(false);
  is2xLockedRef.current = is2xLocked;
  const [speedTransientBadge, setSpeedTransientBadge] = useState<{ text: string; kind: 'lock' | 'normal' } | null>(null);
  const speedBefore2xRef = useRef(1);
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speed2xTagTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speedTransientTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hold2xModeRef = useRef<'none' | 'boost' | 'unlock'>('none');
  const hold2xOriginRef = useRef<{ x: number; y: number } | null>(null);
  const latestPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const did2xDragTransitionRef = useRef(false);
  const last2xEndTimeRef = useRef(0);
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;

  useEffect(() => {
    return () => {
      if (speed2xTagTimerRef.current) clearTimeout(speed2xTagTimerRef.current);
      if (speedTransientTimerRef.current) clearTimeout(speedTransientTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (typeof document !== 'undefined') {
        delete document.body.dataset.elevateHold2xActive;
      }
    };
  }, []);

  // Track whether mouse/pointer is hovering over the bottom control bar
  const [isHoveringControls, setIsHoveringControls] = useState(false);
  const isHoveringControlsRef = useRef(false);
  isHoveringControlsRef.current = isHoveringControls;

  // Refs to allow event listeners and timers to read current open state without stale closures
  const optionsMenuOpenRef = useRef(false);
  const selectedQualityRef = useRef('Auto');
  optionsMenuOpenRef.current = optionsMenuOpen;
  selectedQualityRef.current = currentQuality;

  // Dedicated refs to break state feedback loop with external controllers (e.g. MiniPlayer toggle)
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  // Intent lock & double-tap debounce so stale YouTube onStateChange echoes or iOS synthetic clicks never lag or revert UI
  const userPlayIntentRef = useRef<{ target: boolean; ts: number } | null>(null);
  const lastPlayToggleTimestampRef = useRef<number>(0);
  const buttonTouchOriginRef = useRef<{ x: number; y: number } | null>(null);

  const onPlayStateChangeRef = useRef(onPlayStateChange);
  useEffect(() => {
    onPlayStateChangeRef.current = onPlayStateChange;
  }, [onPlayStateChange]);

  const isControlsVisibleRef = useRef(isControlsVisible);
  isControlsVisibleRef.current = isControlsVisible;
  const lastControlsRevealedAt = useRef(0);

  // Helper: Show streamline and tools controls for a set duration (5s by default)
  const showControlsForDuration = useCallback((duration = 5000) => {
    lastControlsRevealedAt.current = Date.now();
    setIsControlsVisible(true);
    isControlsVisibleRef.current = true;
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = null;
    }
    if (duration > 0) {
      controlsTimeoutRef.current = setTimeout(() => {
        // Auto-hide when video is playing and settings menu is not open
        // (and desktop mouse isn't hovering over controls)
        if (isPlayingRef.current && !optionsMenuOpenRef.current && !isHoveringControlsRef.current) {
          setIsControlsVisible(false);
          isControlsVisibleRef.current = false;
        }
      }, duration);
    }
  }, []);

  // Helper: Hide controls immediately
  const hideControls = useCallback(() => {
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = null;
    }
    setIsHoveringControls(false);
    isHoveringControlsRef.current = false;
    setOptionsMenuOpen(false);
    optionsMenuOpenRef.current = false;
    setIsControlsVisible(false);
    isControlsVisibleRef.current = false;
  }, []);

  // Helper: Toggle controls on single click/tap
  // If visible: re-click hides immediately.
  // If hidden: click shows controls for 5 seconds.
  const toggleControls = useCallback(() => {
    if (isControlsVisibleRef.current) {
      hideControls();
    } else {
      showControlsForDuration(5000);
    }
  }, [hideControls, showControlsForDuration]);

  // Helper: Scientific 5-second decay for in-video note tabs and status notices
  const securityNoticeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const showNoticeWithDecay = useCallback((msg: string, duration = 5000) => {
    setSecurityNotice(msg);
    if (securityNoticeTimeoutRef.current) {
      clearTimeout(securityNoticeTimeoutRef.current);
    }
    securityNoticeTimeoutRef.current = setTimeout(() => {
      setSecurityNotice(null);
      securityNoticeTimeoutRef.current = null;
    }, duration);
  }, []);

  // Safe helper to interact with YouTube player instance without risking widgetapi postMessage / unmounted iframe crashes
  const safeCallPlayer = useCallback((action: (player: any) => void) => {
    try {
      const p = playerRef.current;
      if (!p) return;
      if (typeof p.getIframe === 'function') {
        const iframe = p.getIframe();
        if (!iframe || !iframe.src) return;
      }
      action(p);
    } catch {
      // Safely swallow any widgetapi postMessage / unmounted iframe errors
    }
  }, []);

  useEffect(() => {
    const handleNativeSecurityStatus = (e: any) => {
      const active = Boolean(e?.detail?.isProxyOrVpnActive);
      setIsProxyVpnDetected(active);
      if (active) {
        try {
          if (playerRef.current && typeof playerRef.current.destroy === 'function') {
            playerRef.current.destroy();
          }
        } catch {}
        playerRef.current = null;
        setIsPlayerReady(false);
        setIsPlaying(false);
        const container = document.getElementById(playerContainerId.current);
        if (container) {
          container.innerHTML = '';
        }
      }
    };

    if (typeof window !== 'undefined' && (window as any).__ELEVATE_NETWORK_SECURITY?.isProxyOrVpnActive) {
      setIsProxyVpnDetected(true);
    }

    window.addEventListener('elevate_security_status', handleNativeSecurityStatus);
    return () => {
      window.removeEventListener('elevate_security_status', handleNativeSecurityStatus);
    };
  }, [safeCallPlayer]);

  const [rawVideoId, setRawVideoId] = useState<string>(() =>
    encryptedVideoId?.trim().startsWith('enc_v2:') ? '' : deobfuscateVideoKey(encryptedVideoId)
  );

  useEffect(() => {
    let cancelled = false;
    if (encryptedVideoId?.trim().startsWith('enc_v2:')) {
      decryptLiveVideoPayload(encryptedVideoId).then((id) => {
        if (!cancelled) setRawVideoId(id);
      });
    } else {
      setRawVideoId(deobfuscateVideoKey(encryptedVideoId));
    }
    return () => {
      cancelled = true;
    };
  }, [encryptedVideoId]);

  const safeVideoId =
    extractYouTubeId(rawVideoId) ||
    (/^[a-zA-Z0-9_-]{11}$/.test(rawVideoId) ? rawVideoId : 'WUvTyaaNkzM');

  // Secure thumbnail resolution: Never construct raw i.ytimg.com links directly to prevent video ID leakage
  const resolvedThumbnail = getLectureThumbnailUrl({ encryptedVideoId, thumbnailUrl: thumbnailUrl || posterUrl });
  const posterSource =
    resolvedThumbnail ||
    posterUrl ||
    thumbnailUrl ||
    '/assets/default-course-banner.png';

  const [activePosterImage, setActivePosterImage] = useState<string>(posterSource);

  useEffect(() => {
    setActivePosterImage(posterSource);
  }, [posterSource]);

  // Dynamic Moving DRM Watermark Position (drifts smoothly across screen with gentle easing, 0 flicker)
  useEffect(() => {
    const waypoints = [
      { top: 22, left: 18 },
      { top: 28, left: 62 },
      { top: 65, left: 68 },
      { top: 58, left: 22 },
      { top: 35, left: 45 },
      { top: 70, left: 40 },
      { top: 25, left: 30 },
    ];
    let step = 0;
    const interval = setInterval(() => {
      step = (step + 1) % waypoints.length;
      const base = waypoints[step];
      const jitterTop = Math.floor((Math.random() - 0.5) * 6);
      const jitterLeft = Math.floor((Math.random() - 0.5) * 6);
      setWatermarkPos({
        top: Math.max(16, Math.min(74, base.top + jitterTop)),
        left: Math.max(12, Math.min(72, base.left + jitterLeft)),
      });
    }, 11000);
    return () => clearInterval(interval);
  }, []);

  // Ephemeral Batch Token Verification Gateway
  useEffect(() => {
    let isCancelled = false;

    // Strict Anti-Sniffer Guard: Never request or exchange tokens if network interception is active
    if (isProxyVpnDetected) {
      setAuthStatus('denied');
      setAuthError('Security Violation: Active network proxy / VPN detected.');
      return;
    }

    setAuthStatus('verifying');

    requestPlaybackToken(user, batchId, {
      id: lectureId,
      batchId,
      subjectId: 'sub-01',
      chapterId: 'chap-01',
      title,
      description: '',
      durationMinutes: 10,
      videoSourceType: 'youtube',
      encryptedVideoId,
      thumbnailUrl: '',
      order: 1,
      isFreePreview: false,
      pdfNotes: [],
      createdAt: new Date().toISOString(),
    }, isGuestAllowed).then((res) => {
      if (isCancelled) return;
      if (res.isAuthorized && res.token) {
        setAuthStatus('authorized');
        setPlaybackToken(res.token);
      } else {
        setAuthStatus('denied');
        setAuthError(res.errorMessage || 'Access Denied: Batch Enrollment Required');
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [user, batchId, lectureId, encryptedVideoId, isGuestAllowed, isProxyVpnDetected]);

  // Seamless 45-second background token renewal
  useEffect(() => {
    if (authStatus !== 'authorized') return;
    const renewTimer = setInterval(() => {
      requestPlaybackToken(user, batchId, {
        id: lectureId,
        batchId,
        subjectId: 'sub-01',
        chapterId: 'chap-01',
        title,
        description: '',
        durationMinutes: 10,
        videoSourceType: 'youtube',
        encryptedVideoId,
        thumbnailUrl: '',
        order: 1,
        isFreePreview: false,
        pdfNotes: [],
        createdAt: new Date().toISOString(),
      }, isGuestAllowed).then((res) => {
        if (res.isAuthorized && res.token) {
          setPlaybackToken(res.token);
        }
      });
    }, 45000);
    return () => clearInterval(renewTimer);
  }, [authStatus, user, batchId, lectureId, isGuestAllowed]);

  // Real-time Developer Tools Active Tamper Protection
  useEffect(() => {
    const cleanup = initDevToolsDetector((isOpen) => {
      setIsDevToolsOpen(isOpen);
      if (isOpen) {
        safeCallPlayer((p) => {
          if (p.pauseVideo) {
            p.pauseVideo();
            setIsPlaying(false);
          }
        });
      }
    });
    return cleanup;
  }, [safeCallPlayer]);

  // Load YouTube IFrame API once
  useEffect(() => {
    if (!window.YT) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      const firstScriptTag = document.getElementsByTagName('script')[0];
      firstScriptTag?.parentNode?.insertBefore(tag, firstScriptTag);
    }
  }, []);

  // Handle external seek requests (e.g. clicking a timestamped personal note or milestone)
  useEffect(() => {
    if (seekToSeconds !== undefined && seekToSeconds !== null && isPlayerReady) {
      safeCallPlayer((p) => {
        if (typeof p.seekTo === 'function') {
          p.seekTo(seekToSeconds, true);
          p.playVideo?.();
          isPlayingRef.current = true;
          setIsPlaying(true);
          onPlayStateChangeRef.current?.(true);
          setCurrentTime(seekToSeconds);
        }
      });
    }
  }, [seekToSeconds, isPlayerReady, safeCallPlayer]);

  // Synchronize external play/pause state (e.g. from YouTube MiniPlayer controls)
  // Clean one-way sink: updates player hardware without triggering an echo feedback loop
  useEffect(() => {
    if (isPlayingProp === undefined) return;
    if (isPlayingRef.current === isPlayingProp) return;

    isPlayingRef.current = isPlayingProp;
    setIsPlaying(isPlayingProp);
    userPlayIntentRef.current = { target: isPlayingProp, ts: Date.now() };

    safeCallPlayer((p) => {
      if (isPlayingProp) {
        if (p.playVideo) p.playVideo();
        setHasEverPlayed(true);
      } else {
        if (p.pauseVideo) p.pauseVideo();
      }
    });
  }, [isPlayingProp, safeCallPlayer]);

  // Synchronous Custom Event listener for instant zero-latency miniplayer controls
  useEffect(() => {
    const handleGlobalToggle = (e: any) => {
      const shouldPlay = e.detail?.isPlaying;
      if (shouldPlay !== undefined) {
        userPlayIntentRef.current = { target: shouldPlay, ts: Date.now() };
        setIsPlaying(shouldPlay);
        isPlayingRef.current = shouldPlay;
        safeCallPlayer((p) => {
          if (shouldPlay) {
            if (p.playVideo) p.playVideo();
            setHasEverPlayed(true);
          } else {
            if (p.pauseVideo) p.pauseVideo();
          }
        });
      }
    };
    window.addEventListener('elevate_player_toggle_play', handleGlobalToggle);
    return () => window.removeEventListener('elevate_player_toggle_play', handleGlobalToggle);
  }, [safeCallPlayer]);

  // Initialize or re-create player with high definition rendering
  useEffect(() => {
    let checkInterval: any = null;

    if (authStatus !== 'authorized' || isProxyVpnDetected) {
      try {
        if (playerRef.current && typeof playerRef.current.destroy === 'function') {
          playerRef.current.destroy();
        }
      } catch {}
      playerRef.current = null;
      setIsPlayerReady(false);
      const container = document.getElementById(playerContainerId.current);
      if (container) {
        container.innerHTML = '';
      }
      return;
    }

    if (!rawVideoId) return;

    if (!autoPlay && !isMini) {
      setHasEverPlayed(false);
      setIsPlaying(false);
      setIsBufferingOrStarting(false);
    }

    const initPlayer = () => {
      if (!window.YT || !window.YT.Player) return false;
      if (!document.getElementById(playerContainerId.current)) return false;

      // Extract and sanitize valid 11-char ID
      const safeVideoId =
        extractYouTubeId(rawVideoId) ||
        (/^[a-zA-Z0-9_-]{11}$/.test(rawVideoId) ? rawVideoId : 'WUvTyaaNkzM');

      // Destroy existing player if any
      try {
        if (playerRef.current && typeof playerRef.current.destroy === 'function') {
          playerRef.current.destroy();
        }
      } catch {}
      playerRef.current = null;
      setIsPlayerReady(false);

      try {
        // Classplus-style Cloaked Embedding:
        // Do NOT pass `videoId` in the YT.Player constructor options.
        // YouTube then initializes the iframe with `https://www.youtube.com/embed/?...`
        // without exposing any video ID in the HTTP GET path (hiding it from HTTP Toolkit / network sniffers).
        playerRef.current = new window.YT.Player(playerContainerId.current, {
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: (autoPlay || isMini) ? 1 : 0,
            controls: 0, // Hides native YouTube controls
            disablekb: 1, // Disable keyboard controls to prevent unmasking
            fs: 0, // Hide YouTube's native fullscreen button
            modestbranding: 1, // Suppress YouTube logo
            rel: 0, // Do not show related videos
            iv_load_policy: 3, // Disable annotations
            playsinline: 1,
            cc_load_policy: 0, // Controlled via our custom CC button
            origin: window.location.origin,
            enablejsapi: 1,
            widget_referrer: window.location.origin,
            vq: 'hd1080',
            hd: 1,
            suggestedQuality: 'hd1080',
          },
          events: {
            onReady: (event: any) => {
              setIsPlayerReady(true);

              // iOS Safari/PWA blocks unmuted loadVideoById autoplay without a direct tap inside the iframe
              const shouldPlay = !IS_IOS_DEVICE && (autoPlay || isMini) && isPlayingProp !== false;
              const startSec = (seekToSeconds !== undefined && seekToSeconds !== null && seekToSeconds > 0) ? seekToSeconds : 0;
              const loadOpts = {
                videoId: safeVideoId,
                ...(startSec > 0 ? { startSeconds: startSec } : {}),
                suggestedQuality: 'hd1080',
              };

              // Phase 2: Send the videoId strictly through encrypted postMessage command
              if (shouldPlay) {
                try {
                  claimGlobalActivePlayer(playerContainerId.current);
                  event.target.loadVideoById(loadOpts);
                  isPlayingRef.current = true;
                  setIsPlaying(true);
                  setIsBufferingOrStarting(true);
                  setIsLiveStopped(false);
                  onPlayStateChangeRef.current?.(true);
                } catch {}
              } else {
                try {
                  event.target.cueVideoById(loadOpts);
                  setIsBufferingOrStarting(false);
                  if (isLive) {
                    setIsLiveStopped(true);
                  }
                } catch {}
              }

              const total = event.target.getDuration() || 0;
              if (total > 0) {
                setDuration(total);
                if (onProgress) onProgress(startSec, total);
              }

              // Detect and enforce maximum HD playback quality
              try {
                if (event.target.getAvailableQualityLevels) {
                  const levels = event.target.getAvailableQualityLevels();
                  if (Array.isArray(levels) && levels.length > 0) {
                    setAvailableQualityLevels(levels);
                  }
                }
                const targetLabel = selectedQualityRef.current || '1080p HD';
                const targetObj = QUALITY_OPTIONS.find((o) => o.label === targetLabel);
                const qualityValue = targetObj && targetObj.value !== 'default' ? targetObj.value : 'hd1080';

                if (event.target.setPlaybackQualityRange) {
                  event.target.setPlaybackQualityRange(qualityValue, 'highres');
                }
                if (event.target.setPlaybackQuality) {
                  event.target.setPlaybackQuality(qualityValue);
                }

                // Send direct postMessage commands to ensure DASH pipeline locks to highest quality
                try {
                  const iframe = containerRef.current?.querySelector('iframe');
                  if (iframe?.contentWindow) {
                    iframe.contentWindow.postMessage(JSON.stringify({
                      event: 'command',
                      func: 'setPlaybackQuality',
                      args: [qualityValue]
                    }), '*');
                    iframe.contentWindow.postMessage(JSON.stringify({
                      event: 'command',
                      func: 'setPlaybackQualityRange',
                      args: [qualityValue, 'highres']
                    }), '*');
                  }
                } catch {}

                // Strictly turn off subtitles/captions by default on start
                if (event.target.unloadModule) {
                  event.target.unloadModule('captions');
                }
                if (event.target.setOption) {
                  event.target.setOption('captions', 'track', {});
                  event.target.setOption('captions', 'reload', false);
                }
              } catch {
                // fallback
              }
            },
            onPlaybackQualityChange: (event: any) => {
              const qCode = event.data;
              if (qCode && QUALITY_CODE_TO_LABEL[qCode]) {
                const label = QUALITY_CODE_TO_LABEL[qCode];
                if (selectedQualityRef.current.startsWith('Auto')) {
                  setCurrentQuality(`Auto (${label})`);
                } else {
                  setCurrentQuality(label);
                }
              }
              try {
                if (event.target.getAvailableQualityLevels) {
                  const levels = event.target.getAvailableQualityLevels();
                  if (Array.isArray(levels) && levels.length > 0) {
                    setAvailableQualityLevels(levels);
                  }
                }
              } catch {}
            },
            onStateChange: (event: any) => {
              // YT.PlayerState: -1 (unstarted), 0 (ended), 1 (playing), 2 (paused), 3 (buffering), 5 (video cued)
              try {
                const streamDuration = event.target.getDuration ? (event.target.getDuration() || 0) : 0;
                if (streamDuration > 0) {
                  setDuration((prev) => (prev <= 0 ? streamDuration : prev));
                }
              } catch {}

              if (event.data === 1) {
                const activeIntent = userPlayIntentRef.current;
                if (activeIntent && activeIntent.target === false && Date.now() - activeIntent.ts < 1800) {
                  // Stale PLAYING event arriving right after user tapped Pause; keep Pause responsive
                  try {
                    event.target.pauseVideo?.();
                  } catch {}
                  return;
                }
                if (activeIntent && activeIntent.target === true) {
                  userPlayIntentRef.current = null;
                }
                claimGlobalActivePlayer(playerContainerId.current);
                isPlayingRef.current = true;
                setIsPlaying(true);
                setIsLiveStopped(false);
                setIsWindowObscured(false);
                const isInitialStart = !hasEverPlayed;
                setHasEverPlayed(true);
                setIsBufferingOrStarting(false);
                onPlayStateChangeRef.current?.(true);

                // Auto-hide controls after 5 seconds ONLY on initial video start or if controls were already open
                // Never wake up controls during/after seeking or 2X speed!
                if (isInitialStart) {
                  showControlsForDuration(5000);
                } else if (isControlsVisibleRef.current && !seekFeedbackRef.current && !is2xSpeedActiveRef.current) {
                  showControlsForDuration(5000);
                }

                // Enforce maximum available quality only on initial start (avoid DASH audio/video glitch on resume)
                if (isInitialStart) {
                  try {
                    const targetLabel = selectedQualityRef.current || '1080p HD';
                    const targetObj = QUALITY_OPTIONS.find((o) => o.label === targetLabel);
                    const qualityValue = targetObj && targetObj.value !== 'default' ? targetObj.value : 'hd1080';
                    if (event.target.setPlaybackQualityRange) {
                      event.target.setPlaybackQualityRange(qualityValue, 'highres');
                    } else if (event.target.setPlaybackQuality) {
                      event.target.setPlaybackQuality(qualityValue);
                    }
                    if (event.target.getAvailableQualityLevels) {
                      const levels = event.target.getAvailableQualityLevels();
                      if (Array.isArray(levels) && levels.length > 0) {
                        setAvailableQualityLevels(levels);
                      } else {
                        setTimeout(() => {
                          try {
                            const delayed = event.target?.getAvailableQualityLevels?.();
                            if (Array.isArray(delayed) && delayed.length > 0) {
                              setAvailableQualityLevels(delayed);
                            }
                          } catch {}
                        }, 800);
                      }
                    }

                    // Force captions off if not explicitly toggled on by user
                    if (!captionsEnabledRef.current) {
                      if (event.target.unloadModule) {
                        event.target.unloadModule('captions');
                      }
                      if (event.target.setOption) {
                        event.target.setOption('captions', 'track', {});
                        event.target.setOption('captions', 'reload', false);
                      }
                    }
                  } catch {}
                }
              } else if (event.data === 2) {
                const activeIntent = userPlayIntentRef.current;
                // In Live Mode, show recovery Play button if paused, while preserving current DRM & auto-resume protocol
                if (isLive) {
                  if (activeIntent && activeIntent.target === true && Date.now() - activeIntent.ts < 1200) {
                    return;
                  }
                  setIsLiveStopped(true);
                  if (typeof document !== 'undefined' && !document.hidden && currentActivePlayerInstanceId === playerContainerId.current) {
                    setTimeout(() => {
                      try {
                        if (!document.hidden && currentActivePlayerInstanceId === playerContainerId.current) {
                          const dur = event.target.getDuration ? (event.target.getDuration() || 0) : 0;
                          const curr = event.target.getCurrentTime ? (event.target.getCurrentTime() || 0) : 0;
                          if (dur > 0 && curr < dur - 8) {
                            event.target.seekTo?.(dur, true);
                          }
                          event.target.playVideo?.();
                        }
                      } catch {}
                    }, 150);
                  }
                  return;
                }
                // Ignore transient seek pause events or stale pause echoes right after user tapped Play
                if (
                  seekFeedbackRef.current ||
                  Date.now() - lastSeekEndTimeRef.current < 800 ||
                  (activeIntent && activeIntent.target === true && Date.now() - activeIntent.ts < 1800)
                ) {
                  return;
                }
                if (activeIntent && activeIntent.target === false) {
                  userPlayIntentRef.current = null;
                }
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsBufferingOrStarting(false);
                onPlayStateChangeRef.current?.(false);
                // When paused, keep controls visible so student can see controls & timeline
                if (controlsTimeoutRef.current) {
                  clearTimeout(controlsTimeoutRef.current);
                  controlsTimeoutRef.current = null;
                }
                setIsControlsVisible(true);
                isControlsVisibleRef.current = true;
              } else if (event.data === 0) {
                isPlayingRef.current = false;
                setIsPlaying(false);
                setIsBufferingOrStarting(false);
                onPlayStateChangeRef.current?.(false);
                setIsControlsVisible(true);
                isControlsVisibleRef.current = true;
                if (isLive) {
                  setIsLiveStopped(true);
                }
                if (onComplete) onComplete();
              } else if (event.data === 5) {
                // Video cued (for non-autoplay previews or browser autoplay blocks)
                setIsBufferingOrStarting(false);
                if (isLive) {
                  setIsLiveStopped(true);
                }
              }
            },
            onError: (errEvent: any) => {
              console.warn('YouTube Player runtime event code:', errEvent?.data);
              setIsBufferingOrStarting(false);
              if (isLive) {
                setIsLiveStopped(true);
              }
              showNoticeWithDecay('Connecting to alternative high-speed stream...', 4000);
            },
          },
        });
        return true;
      } catch (err) {
        console.warn('Failed to initialize YouTube Player instance:', err);
        return false;
      }
    };

    if (window.YT && window.YT.Player) {
      initPlayer();
    } else {
      checkInterval = setInterval(() => {
        if (window.YT && window.YT.Player) {
          if (initPlayer()) {
            clearInterval(checkInterval);
          }
        }
      }, 200);
    }

    return () => {
      if (checkInterval) clearInterval(checkInterval);
      setIsPlayerReady(false);
      try {
        if (playerRef.current && typeof playerRef.current.destroy === 'function') {
          playerRef.current.destroy();
        }
      } catch {}
      playerRef.current = null;
    };
  }, [rawVideoId, authStatus, isProxyVpnDetected]);

  // Update current time every 500ms when playing
  useEffect(() => {
    let timer: any = null;
    if (isPlaying) {
      timer = setInterval(() => {
        safeCallPlayer((p) => {
          if (p.getCurrentTime) {
            const curr = p.getCurrentTime() || 0;
            const dur = p.getDuration ? (p.getDuration() || duration) : duration;
            setCurrentTime(curr);
            if (dur && dur !== duration) setDuration(dur);
            if (onProgress) onProgress(curr, dur);
          }
        });
      }, 500);
    }
    return () => clearInterval(timer);
  }, [isPlaying, duration, onProgress, safeCallPlayer]);

  const handleSkip = useCallback((seconds: number) => {
    safeCallPlayer((p) => {
      if (p.getCurrentTime && p.seekTo) {
        const curr = p.getCurrentTime() || 0;
        const maxTime = duration > 0 ? duration : 999999;
        const nextTime = Math.max(0, Math.min(maxTime, curr + seconds));
        p.seekTo(nextTime, true);
        setCurrentTime(nextTime);
      }
    });
  }, [safeCallPlayer, duration]);

  // Touch & Tap gesture tracking for mobile & desktop
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTouchHandledTimeRef = useRef<number>(0);

  const showSpeedTransientBadge = useCallback((text: string, kind: 'lock' | 'normal') => {
    setSpeedTransientBadge({ text, kind });
    if (speedTransientTimerRef.current) {
      clearTimeout(speedTransientTimerRef.current);
    }
    speedTransientTimerRef.current = setTimeout(() => {
      setSpeedTransientBadge(null);
      speedTransientTimerRef.current = null;
    }, 1500);
  }, []);

  const clearSpeed2xTagTimer = useCallback(() => {
    if (speed2xTagTimerRef.current) {
      clearTimeout(speed2xTagTimerRef.current);
      speed2xTagTimerRef.current = null;
    }
  }, []);

  // 1. Hold to 2X Speed Handler (3s auto-hide tag; drag down to lock 2X; hold & drag up to restore 1X)
  const startHold2xTimer = useCallback((clientX: number, clientY: number, target: HTMLElement) => {
    if (!isPlayingRef.current || isLive) return;

    const alreadyAt2x = is2xLockedRef.current || playbackSpeedRef.current === 2;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    if (!alreadyAt2x && ratio < 0.35) return; // Left 35% reserved for rewind double-tap unless locked at 2X

    latestPointerPosRef.current = { x: clientX, y: clientY };
    did2xDragTransitionRef.current = false;

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }

    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      if (!isPlayingRef.current) return;

      const anchor = latestPointerPosRef.current || { x: clientX, y: clientY };
      hold2xOriginRef.current = anchor;
      is2xSpeedActiveRef.current = true;
      if (typeof document !== 'undefined') {
        document.body.dataset.elevateHold2xActive = '1';
      }
      setIs2xSpeedActive(true);
      setIs2xTagVisible(true);
      clearSpeed2xTagTimer();
      speed2xTagTimerRef.current = setTimeout(() => {
        setIs2xTagVisible(false);
        speed2xTagTimerRef.current = null;
      }, 3000);

      // Immediately hide controls so video is unobstructed during hold
      hideControls();

      if (is2xLockedRef.current || playbackSpeedRef.current === 2) {
        hold2xModeRef.current = 'unlock';
      } else {
        hold2xModeRef.current = 'boost';
        speedBefore2xRef.current = playbackSpeedRef.current;
        safeCallPlayer((p) => {
          p.setPlaybackRate?.(2);
        });
      }

      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate(35);
        } catch {}
      }
    }, 350);
  }, [isLive, safeCallPlayer, hideControls, clearSpeed2xTagTimer]);

  const handleHold2xDragMove = useCallback((clientX: number, clientY: number) => {
    latestPointerPosRef.current = { x: clientX, y: clientY };
    if (!is2xSpeedActiveRef.current || !hold2xOriginRef.current) return;

    const dx = clientX - hold2xOriginRef.current.x;
    const dy = clientY - hold2xOriginRef.current.y;
    const DRAG_THRESHOLD_PX = 42;
    if (Math.abs(dy) < DRAG_THRESHOLD_PX || Math.abs(dy) < Math.abs(dx) * 0.85) return;

    if (hold2xModeRef.current === 'boost' && dy >= DRAG_THRESHOLD_PX) {
      clearSpeed2xTagTimer();
      setIs2xTagVisible(false);
      is2xSpeedActiveRef.current = false;
      setIs2xSpeedActive(false);
      hold2xModeRef.current = 'none';
      hold2xOriginRef.current = null;
      did2xDragTransitionRef.current = true;
      last2xEndTimeRef.current = Date.now();
      is2xLockedRef.current = true;
      setIs2xLocked(true);
      playbackSpeedRef.current = 2;
      setPlaybackSpeed(2);
      safeCallPlayer((p) => {
        p.setPlaybackRate?.(2);
      });
      hideControls();
      triggerLightHaptic();
      showSpeedTransientBadge('2× Speed Locked', 'lock');
    } else if (hold2xModeRef.current === 'unlock' && dy <= -DRAG_THRESHOLD_PX) {
      clearSpeed2xTagTimer();
      setIs2xTagVisible(false);
      is2xSpeedActiveRef.current = false;
      setIs2xSpeedActive(false);
      hold2xModeRef.current = 'none';
      hold2xOriginRef.current = null;
      did2xDragTransitionRef.current = true;
      last2xEndTimeRef.current = Date.now();
      is2xLockedRef.current = false;
      setIs2xLocked(false);
      playbackSpeedRef.current = 1;
      setPlaybackSpeed(1);
      safeCallPlayer((p) => {
        p.setPlaybackRate?.(1);
      });
      hideControls();
      triggerLightHaptic();
      showSpeedTransientBadge('1× Speed Restored', 'normal');
    }
  }, [clearSpeed2xTagTimer, safeCallPlayer, hideControls, showSpeedTransientBadge]);

  const releaseHold2x = useCallback((): boolean => {
    if (typeof document !== 'undefined') {
      delete document.body.dataset.elevateHold2xActive;
    }
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    clearSpeed2xTagTimer();
    setIs2xTagVisible(false);
    hold2xOriginRef.current = null;

    if (did2xDragTransitionRef.current) {
      did2xDragTransitionRef.current = false;
      hold2xModeRef.current = 'none';
      hideControls();
      return true;
    }

    if (is2xSpeedActiveRef.current) {
      const activeMode = hold2xModeRef.current;
      hold2xModeRef.current = 'none';
      is2xSpeedActiveRef.current = false;
      setIs2xSpeedActive(false);
      last2xEndTimeRef.current = Date.now();
      if (activeMode === 'boost') {
        const prevSpeed = speedBefore2xRef.current || 1;
        safeCallPlayer((p) => {
          p.setPlaybackRate?.(prevSpeed);
        });
      }
      // Keep controls hidden after release so video continues full-screen seamlessly
      hideControls();
      return true;
    }
    return false;
  }, [clearSpeed2xTagTimer, safeCallPlayer, hideControls]);

  // 2. Surface Tap & Double-Tap seek gestures (10s Rewind on Left, 10s Forward on Right, Instant toggle in Center)
  const handleSurfaceTap = useCallback((zone: 'left' | 'center' | 'right') => {
    const now = Date.now();
    const DOUBLE_TAP_WINDOW = 280;

    // If options menu is open, tapping anywhere outside dismisses the options menu while preserving controls
    if (optionsMenuOpenRef.current) {
      setOptionsMenuOpen(false);
      optionsMenuOpenRef.current = false;
      showControlsForDuration(5000);
      return;
    }

    // Suppress accidental tap right after 2X speed hold release
    if (now - last2xEndTimeRef.current < 350) {
      return;
    }

    // 1. CENTER ZONE (or LIVE MODE): Instant Single-Tap Toggle for controls (no double-tap seek in Live Mode)
    if (isLive || zone === 'center') {
      if (tapTimeoutRef.current) {
        clearTimeout(tapTimeoutRef.current);
        tapTimeoutRef.current = null;
      }
      lastTapRef.current = { time: 0, side: 'left' };
      toggleControls();
      return;
    }

    // 2. DOUBLE-TAP SEEK CHECK (Left or Right zone):
    // If consecutive tap on same side within window (or while seek ripple is actively running):
    const isConsecutiveSeekTap =
      lastTapRef.current.side === zone &&
      (now - lastTapRef.current.time < DOUBLE_TAP_WINDOW ||
        (seekFeedbackRef.current && now - lastTapRef.current.time < 650));

    if (isConsecutiveSeekTap) {
      // Cancel pending single tap timeout so controls NEVER show!
      if (tapTimeoutRef.current) {
        clearTimeout(tapTimeoutRef.current);
        tapTimeoutRef.current = null;
      }

      // Hide all controls overlay immediately so screen remains 100% full
      hideControls();

      const delta = zone === 'left' ? -10 : 10;
      handleSkip(delta);

      setSeekFeedback((prev) => {
        const nextSeconds = prev && prev.side === zone ? prev.seconds + 10 : 10;
        return { side: zone, seconds: nextSeconds };
      });
      seekFeedbackRef.current = true;

      if (seekFeedbackTimeoutRef.current) {
        clearTimeout(seekFeedbackTimeoutRef.current);
      }
      seekFeedbackTimeoutRef.current = setTimeout(() => {
        setSeekFeedback(null);
        seekFeedbackRef.current = false;
        lastSeekEndTimeRef.current = Date.now();
        // Strict guarantee: controls stay completely hidden after seek ripple ends
        setIsControlsVisible(false);
        isControlsVisibleRef.current = false;
      }, 650);

      lastTapRef.current = { time: now, side: zone };
      return;
    }

    // 3. FIRST TAP ON LEFT OR RIGHT:
    // Wait for DOUBLE_TAP_WINDOW to distinguish single tap from double tap seek
    lastTapRef.current = { time: now, side: zone };
    if (tapTimeoutRef.current) {
      clearTimeout(tapTimeoutRef.current);
    }

    tapTimeoutRef.current = setTimeout(() => {
      // Single tap confirmed: toggle controls (re-click hides, click reveals for 5s)
      toggleControls();
      lastTapRef.current = { time: 0, side: zone };
      tapTimeoutRef.current = null;
    }, DOUBLE_TAP_WINDOW);
  }, [toggleControls, hideControls, showControlsForDuration, handleSkip]);

  const getZoneFromX = (clientX: number, target: HTMLElement): 'left' | 'center' | 'right' => {
    if (isLive) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return 'center';
    const relativeX = clientX - rect.left;
    const ratio = relativeX / rect.width;
    if (ratio < 0.35) return 'left';
    if (ratio > 0.65) return 'right';
    return 'center';
  };

  const handleSurfaceTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 1) {
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
      };
      startHold2xTimer(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
    }
  };

  const handleSurfaceTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || e.touches.length === 0) return;
    const touchX = e.touches[0].clientX;
    const touchY = e.touches[0].clientY;
    handleHold2xDragMove(touchX, touchY);
    if (is2xSpeedActiveRef.current) return;
    const dx = touchX - touchStartRef.current.x;
    const dy = touchY - touchStartRef.current.y;
    // Cancel pending hold timer if finger moves significantly before activation (e.g. swipe/scroll)
    if (Math.hypot(dx, dy) > 12) {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }
  };

  const handleSurfaceTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const was2x = releaseHold2x();
    if (!touchStartRef.current || e.changedTouches.length === 0) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const dx = endX - touchStartRef.current.x;
    const dy = endY - touchStartRef.current.y;
    const dur = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;

    // ALWAYS mark touch handled on any touch release so synthetic mouse clicks are reliably suppressed
    lastTouchHandledTimeRef.current = Date.now();

    // YouTube-style vertical swipe on video surface:
    // Swipe UP while in portrait -> enter Fullscreen & rotate to Landscape
    // Swipe DOWN while in fullscreen -> exit Fullscreen & restore Portrait
    if (!was2x && !isMini && dur < 650 && Math.abs(dy) >= 48 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      if (dy < 0 && !isFullscreen) {
        triggerLightHaptic();
        toggleFullscreen();
        return;
      }
      if (dy > 0 && isFullscreen) {
        triggerLightHaptic();
        toggleFullscreen();
        return;
      }
    }

    // If this release was from a 2X hold or long press, do NOT trigger any tap
    if (was2x || dur >= 350) {
      return;
    }

    // Standard touch slop: allow up to 30px displacement for natural mobile touchscreen finger squish/roll
    if (Math.hypot(dx, dy) < 30) {
      const zone = getZoneFromX(endX, e.currentTarget);
      handleSurfaceTap(zone);
    }
  };

  const handleSurfaceMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return; // Left mouse button only
    startHold2xTimer(e.clientX, e.clientY, e.currentTarget);
  };

  const handleSurfaceMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    handleHold2xDragMove(e.clientX, e.clientY);
  };

  const handleSurfaceMouseUp = () => {
    releaseHold2x();
  };

  const handleSurfaceMouseLeave = () => {
    releaseHold2x();
  };

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // If handled by touch within 1200ms or if just released 2x hold within 500ms, suppress synthetic click
    if (Date.now() - lastTouchHandledTimeRef.current < 1200 || Date.now() - last2xEndTimeRef.current < 500) {
      return;
    }
    const zone = getZoneFromX(e.clientX, e.currentTarget);
    handleSurfaceTap(zone);
  };

  // Web MediaSession API: registers lock-screen / OS media-tray controls and signals active background media
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const ms = navigator.mediaSession;
      if (typeof (window as any).MediaMetadata === 'function') {
        ms.metadata = new (window as any).MediaMetadata({
          title: title || (isLive ? 'Live Class' : 'Video Lesson'),
          artist: APP_BRAND.name || 'Elevate',
          album: isLive ? 'Live Stream' : 'Course Lecture',
        });
      }
      ms.playbackState = isPlaying ? 'playing' : 'paused';
      ms.setActionHandler('play', () => {
        safeCallPlayer((p) => {
          p.playVideo?.();
        });
      });
      ms.setActionHandler('pause', () => {
        if (!isLive) {
          handlePause();
        }
      });
    } catch {}
  }, [isPlaying, title, isLive, safeCallPlayer]);

  // Web Floating Picture-in-Picture (Document PiP on supported desktop browsers)
  const webPipWindowRef = useRef<Window | null>(null);
  const handleToggleWebPip = async () => {
    try {
      const existing = webPipWindowRef.current;
      if (existing && !existing.closed) {
        existing.close();
        webPipWindowRef.current = null;
        return;
      }
      const docPip = (window as any).documentPictureInPicture;
      if (!docPip || typeof docPip.requestWindow !== 'function') {
        showNoticeWithDecay('Floating PiP requires Chrome/Edge desktop or the Android App.', 4000);
        return;
      }
      const pipWin: Window = await docPip.requestWindow({ width: 480, height: 270 });
      webPipWindowRef.current = pipWin;
      const hostEl = containerRef.current;
      if (!hostEl) return;
      const parentEl = hostEl.parentElement;
      const nextSibling = hostEl.nextSibling;

      // Copy stylesheets so player controls render identically in floating window
      Array.from(document.styleSheets).forEach((sheet) => {
        try {
          if (sheet.href) {
            const link = pipWin.document.createElement('link');
            link.rel = 'stylesheet';
            link.href = sheet.href;
            pipWin.document.head.appendChild(link);
          } else if (sheet.cssRules) {
            const style = pipWin.document.createElement('style');
            style.textContent = Array.from(sheet.cssRules).map((r) => r.cssText).join('\n');
            pipWin.document.head.appendChild(style);
          }
        } catch {}
      });
      pipWin.document.body.style.margin = '0';
      pipWin.document.body.style.background = '#000';
      pipWin.document.body.style.width = '100vw';
      pipWin.document.body.style.height = '100vh';
      pipWin.document.body.style.overflow = 'hidden';
      pipWin.document.body.appendChild(hostEl);

      pipWin.addEventListener('pagehide', () => {
        webPipWindowRef.current = null;
        try {
          if (parentEl && !parentEl.contains(hostEl)) {
            if (nextSibling && nextSibling.parentNode === parentEl) {
              parentEl.insertBefore(hostEl, nextSibling);
            } else {
              parentEl.appendChild(hostEl);
            }
          }
        } catch {}
      });
    } catch (err: any) {
      showNoticeWithDecay(err?.message || 'Could not open floating PiP window.', 3500);
    }
  };

  // Screen Security & Focus Listener (Pause recorded videos if tab/app minimised; keep Live Streams playing & auto-resume to live edge on return)
  useEffect(() => {
    let wasBackgrounded = false;
    let lastCheckedTime = -1;
    let stalledTicks = 0;
    const resumeTimers: ReturnType<typeof setTimeout>[] = [];

    const clearResumeTimers = () => {
      while (resumeTimers.length > 0) {
        const t = resumeTimers.pop();
        if (t) clearTimeout(t);
      }
    };

    const getDesiredQuality = () => {
      const targetLabel = selectedQualityRef.current || '1080p HD';
      const targetObj = QUALITY_OPTIONS.find((o) => o.label === targetLabel);
      return targetObj && targetObj.value !== 'default' ? targetObj.value : 'hd1080';
    };

    const forceLiveEdgeReload = () => {
      if (!isLive || (typeof document !== 'undefined' && document.hidden)) return;
      if (currentActivePlayerInstanceId && currentActivePlayerInstanceId !== playerContainerId.current) return;
      claimGlobalActivePlayer(playerContainerId.current);
      safeCallPlayer((p) => {
        try {
          if (p.loadVideoById) {
            p.loadVideoById({
              videoId: safeVideoId,
              suggestedQuality: getDesiredQuality(),
            });
          } else {
            p.playVideo?.();
          }
          const iframe = containerRef.current?.querySelector('iframe');
          iframe?.contentWindow?.postMessage(
            JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
            '*'
          );
          isPlayingRef.current = true;
          setIsPlaying(true);
          onPlayStateChangeRef.current?.(true);
        } catch {}
      });
    };

    const resumeLivePlayback = (jumpToLiveEdge = false) => {
      if (!isLive || (typeof document !== 'undefined' && document.hidden)) return;
      if (currentActivePlayerInstanceId && currentActivePlayerInstanceId !== playerContainerId.current) return;
      claimGlobalActivePlayer(playerContainerId.current);
      safeCallPlayer((p) => {
        try {
          const state = p.getPlayerState ? p.getPlayerState() : -1;
          const dur = p.getDuration ? (p.getDuration() || 0) : 0;
          const curr = p.getCurrentTime ? (p.getCurrentTime() || 0) : 0;

          if (jumpToLiveEdge && dur > 0 && curr < dur - 8) {
            p.seekTo?.(dur, true);
          }

          if (state !== 1) {
            p.playVideo?.();
            const iframe = containerRef.current?.querySelector('iframe');
            iframe?.contentWindow?.postMessage(
              JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
              '*'
            );
          }
        } catch {}
      });
    };

    const scheduleLiveResume = () => {
      clearResumeTimers();
      const timeAtReturn = (() => {
        let t = -1;
        safeCallPlayer((p) => {
          try {
            t = p.getCurrentTime ? (p.getCurrentTime() || 0) : -1;
          } catch {}
        });
        return t;
      })();

      resumeLivePlayback(true);
      resumeTimers.push(setTimeout(() => resumeLivePlayback(true), 250));
      resumeTimers.push(setTimeout(() => resumeLivePlayback(true), 700));
      resumeTimers.push(
        setTimeout(() => {
          if (!isLive || (typeof document !== 'undefined' && document.hidden)) return;
          safeCallPlayer((p) => {
            try {
              const state = p.getPlayerState ? p.getPlayerState() : -1;
              const curr = p.getCurrentTime ? (p.getCurrentTime() || 0) : -1;
              const isFrozen = state !== 1 || (wasBackgrounded && timeAtReturn >= 0 && curr >= 0 && Math.abs(curr - timeAtReturn) < 0.25);
              if (isFrozen) {
                forceLiveEdgeReload();
              }
              wasBackgrounded = false;
            } catch {}
          });
        }, 1400)
      );
    };

    const markBackgrounded = () => {
      if (isLive) {
        wasBackgrounded = true;
        stalledTicks = 0;
        clearResumeTimers();
      }
    };

    const handleVisibilityChange = () => {
      if (isLive) {
        if (document.hidden) {
          markBackgrounded();
        } else {
          scheduleLiveResume();
        }
        return;
      }
      if (document.hidden && isPlayingRef.current) {
        handlePause();
        showNoticeWithDecay('Playback paused: Application focus lost.', 5000);
      }
    };

    const handleWindowFocus = () => {
      if (isLive && !document.hidden) {
        scheduleLiveResume();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pageshow', handleWindowFocus);
    window.addEventListener('blur', markBackgrounded);

    const capListeners: any[] = [];
    try {
      if (isNativeAndroid()) {
        CapacitorApp.addListener('appStateChange', ({ isActive }) => {
          if (!isLive) return;
          if (isActive) {
            scheduleLiveResume();
          } else {
            markBackgrounded();
          }
        }).then((h) => capListeners.push(h)).catch(() => {});

        CapacitorApp.addListener('resume', () => {
          if (isLive) {
            scheduleLiveResume();
          }
        }).then((h) => capListeners.push(h)).catch(() => {});

        CapacitorApp.addListener('pause', () => {
          markBackgrounded();
        }).then((h) => capListeners.push(h)).catch(() => {});
      }
    } catch {}

    // Watchdog: inspect real YT player state & progress so OS/Recents freeze never leaves live video stuck
    const liveWatchdog = isLive
      ? setInterval(() => {
          if (document.hidden) return;
          if (currentActivePlayerInstanceId && currentActivePlayerInstanceId !== playerContainerId.current) return;
          safeCallPlayer((p) => {
            try {
              const state = p.getPlayerState ? p.getPlayerState() : -1;
              const curr = p.getCurrentTime ? (p.getCurrentTime() || 0) : -1;

              if (state === 1) {
                if (lastCheckedTime >= 0 && curr >= 0 && Math.abs(curr - lastCheckedTime) < 0.15) {
                  stalledTicks += 1;
                } else {
                  stalledTicks = 0;
                  setIsLiveStopped(false);
                }
                lastCheckedTime = curr;
                if (stalledTicks >= 2) {
                  stalledTicks = 0;
                  setIsLiveStopped(true);
                  forceLiveEdgeReload();
                }
                return;
              }

              // If paused (2), unstarted (-1), cued (5), or ended (0) while visible, show recovery Play & auto-resume
              if (state !== 3) {
                setIsBufferingOrStarting(false);
                setIsLiveStopped(true);
                stalledTicks += 1;
                if (autoPlay || isPlayingRef.current) {
                  resumeLivePlayback(true);
                  if (stalledTicks >= 2) {
                    stalledTicks = 0;
                    forceLiveEdgeReload();
                  }
                }
              }
            } catch {}
          });
        }, 1500)
      : null;

    return () => {
      clearResumeTimers();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pageshow', handleWindowFocus);
      window.removeEventListener('blur', markBackgrounded);
      if (liveWatchdog) clearInterval(liveWatchdog);
      capListeners.forEach((h) => {
        try {
          h?.remove?.();
        } catch {}
      });
    };
  }, [isLive, safeVideoId, autoPlay]);

  // Control Handlers
  const handleStartPlayback = () => {
    claimGlobalActivePlayer(playerContainerId.current);
    userPlayIntentRef.current = { target: true, ts: Date.now() };
    setIsBufferingOrStarting(true);
    showControlsForDuration(5000);
    safeCallPlayer((p) => {
      try {
        const state = p.getPlayerState ? p.getPlayerState() : -1;
        if (state === 5 || state === 2) {
          if (p.playVideo) p.playVideo();
        } else if (p.loadVideoById) {
          p.loadVideoById({
            videoId: safeVideoId,
            startSeconds: currentTime > 0 ? currentTime : (seekToSeconds || 0),
            suggestedQuality: 'hd1080',
          });
        } else if (p.playVideo) {
          p.playVideo();
        }
      } catch {
        if (p.playVideo) p.playVideo();
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      // Retain pre-playback poster curtain until onStateChange reports event.data === 1 (PLAYING)
      // so the user never sees YouTube's raw unstarted embed, channel avatar or native controls
      onPlayStateChangeRef.current?.(true);
    });
  };

  const handlePlay = () => {
    if (!hasEverPlayed) {
      handleStartPlayback();
      return;
    }
    userPlayIntentRef.current = { target: true, ts: Date.now() };
    isPlayingRef.current = true;
    setIsPlaying(true);
    onPlayStateChangeRef.current?.(true);
    showControlsForDuration(5000);
    safeCallPlayer((p) => {
      if (p.playVideo) {
        claimGlobalActivePlayer(playerContainerId.current);
        p.playVideo();
      }
    });
  };

  const handlePause = () => {
    userPlayIntentRef.current = { target: false, ts: Date.now() };
    isPlayingRef.current = false;
    setIsPlaying(false);
    onPlayStateChangeRef.current?.(false);
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = null;
    }
    setIsControlsVisible(true);
    isControlsVisibleRef.current = true;
    safeCallPlayer((p) => {
      if (p.pauseVideo) {
        p.pauseVideo();
      }
    });
  };

  const handleLiveEdgeResume = () => {
    claimGlobalActivePlayer(playerContainerId.current);
    userPlayIntentRef.current = { target: true, ts: Date.now() };
    setIsLiveStopped(false);
    setIsBufferingOrStarting(true);
    safeCallPlayer((p) => {
      try {
        const targetLabel = selectedQualityRef.current || '1080p HD';
        const targetObj = QUALITY_OPTIONS.find((o) => o.label === targetLabel);
        const qualityValue = targetObj && targetObj.value !== 'default' ? targetObj.value : 'hd1080';
        if (p.loadVideoById) {
          p.loadVideoById({
            videoId: safeVideoId,
            suggestedQuality: qualityValue,
          });
        } else {
          p.playVideo?.();
        }
        const iframe = containerRef.current?.querySelector('iframe');
        iframe?.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
          '*'
        );
      } catch {
        p.playVideo?.();
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      onPlayStateChangeRef.current?.(true);
    });
  };

  const togglePlay = () => {
    const now = Date.now();
    if (now - lastPlayToggleTimestampRef.current < 180) {
      return;
    }
    lastPlayToggleTimestampRef.current = now;

    if (!hasEverPlayed) {
      handleStartPlayback();
      return;
    }
    if (isPlayingRef.current) {
      handlePause();
    } else {
      handlePlay();
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const targetTime = parseFloat(e.target.value);
    setCurrentTime(targetTime);
    lastTouchHandledTimeRef.current = Date.now();
    lastControlsRevealedAt.current = Date.now();
    showControlsForDuration(5000);
    safeCallPlayer((p) => {
      if (p.seekTo) {
        p.seekTo(targetTime, true);
      }
    });
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackSpeed(speed);
    playbackSpeedRef.current = speed;
    const locked = speed === 2;
    is2xLockedRef.current = locked;
    setIs2xLocked(locked);
    safeCallPlayer((p) => {
      if (p.setPlaybackRate) {
        p.setPlaybackRate(speed);
      }
    });
    setOptionsMenuOpen(false);
  };

  // Video Quality Handler - YouTube-grade HD enforcement & instantaneous buffer refresh
  const handleQualityChange = (q: QualityOption) => {
    setCurrentQuality(q.label);
    selectedQualityRef.current = q.label;
    try {
      secureStorage.setItem('elevate_video_quality', q.label);
    } catch {}

    safeCallPlayer((p) => {
      const qVal = q.value === 'default' ? 'hd1080' : q.value;
      if (q.value === 'default') {
        // Reset to automatic highest adaptive stream
        if (p.setPlaybackQualityRange) {
          p.setPlaybackQualityRange('hd1080', 'highres');
        }
        if (p.setPlaybackQuality) {
          p.setPlaybackQuality('highres');
        }
      } else {
        // Manually enforce selected target resolution
        if (p.setPlaybackQualityRange) {
          p.setPlaybackQualityRange(q.value, q.value);
        }
        if (p.setPlaybackQuality) {
          p.setPlaybackQuality(q.value);
        }
      }

      // Send postMessage directly to YouTube iframe to force DASH engine resolution update
      try {
        const iframe = containerRef.current?.querySelector('iframe');
        if (iframe?.contentWindow) {
          iframe.contentWindow.postMessage(JSON.stringify({
            event: 'command',
            func: 'setPlaybackQuality',
            args: [qVal]
          }), '*');
          iframe.contentWindow.postMessage(JSON.stringify({
            event: 'command',
            func: 'setPlaybackQualityRange',
            args: [qVal, q.value === 'default' ? 'highres' : qVal]
          }), '*');
        }
      } catch {}

      // Trigger YouTube DASH engine to flush buffer and re-fetch chunks immediately in new quality
      if (p.getCurrentTime && p.seekTo) {
        const curr = p.getCurrentTime();
        if (curr > 0) {
          p.seekTo(curr, true);
        }
      }
    });

    setOptionsMenuOpen(false);
    setSecurityNotice(q.label === 'Auto (Best Quality)' ? 'Quality: Auto (Best Available)' : `Quality: ${q.label}`);
    setTimeout(() => setSecurityNotice(null), 2500);
  };

  // Captions / Subtitles Toggle Handler
  const toggleCaptions = () => {
    const nextState = !captionsEnabled;
    setCaptionsEnabled(nextState);

    safeCallPlayer((p) => {
      if (nextState) {
        if (p.loadModule) {
          p.loadModule('captions');
        }
        if (p.setOption) {
          p.setOption('captions', 'track', { languageCode: 'en' });
          p.setOption('captions', 'reload', true);
        }
      } else {
        if (p.unloadModule) {
          p.unloadModule('captions');
        }
        if (p.setOption) {
          p.setOption('captions', 'track', {});
        }
      }
    });

    showNoticeWithDecay(nextState ? 'Subtitles / Captions Enabled' : 'Subtitles Disabled', 5000);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value, 10);
    setVolume(val);
    safeCallPlayer((p) => {
      if (p.setVolume) {
        p.setVolume(val);
        if (val === 0) {
          setIsMuted(true);
          p.mute?.();
        } else if (isMuted) {
          setIsMuted(false);
          p.unMute?.();
        }
      }
    });
  };

  const toggleMute = () => {
    safeCallPlayer((p) => {
      if (isMuted) {
        p.unMute?.();
        setIsMuted(false);
        p.setVolume?.(volume || 50);
      } else {
        p.mute?.();
        setIsMuted(true);
      }
    });
  };

  // Fullscreen & Screen Orientation Management (Auto landscape in fullscreen)
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isNowFullscreen = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );
      setIsFullscreen(isNowFullscreen);

      if (!isNowFullscreen) {
        // When exiting fullscreen, restore original orientation and status bar
        unlockOrientationPortrait().catch(() => {});
        showNativeStatusBar();
        try {
          if (screen.orientation && typeof (screen.orientation as any).unlock === 'function') {
            (screen.orientation as any).unlock();
          } else if ((screen as any).unlockOrientation) {
            (screen as any).unlockOrientation();
          }
        } catch (e) {
          // Ignore unlock errors
        }
      } else {
        lockOrientationLandscape().catch(() => {});
        hideNativeStatusBar();
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    return () => {
      unlockOrientationPortrait().catch(() => {});
      showNativeStatusBar();
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
    };
  }, []);

  const toggleFullscreen = async () => {
    const targetNode = externalFullscreenContainerRef?.current || containerRef.current;
    if (!targetNode) return;

    const el = targetNode as any;
    const isCurrentlyFullscreen = !!(
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement ||
      isFullscreen
    );

    try {
      if (!isCurrentlyFullscreen) {
        // Request fullscreen on container
        if (el.requestFullscreen) {
          await el.requestFullscreen().catch(() => {});
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen().catch(() => {});
        } else if (el.mozRequestFullScreen) {
          await el.mozRequestFullScreen().catch(() => {});
        } else if (el.msRequestFullscreen) {
          await el.msRequestFullscreen().catch(() => {});
        }

        setIsFullscreen(true);
        onFullscreenChange?.(true);
        hideNativeStatusBar();
        await lockOrientationLandscape();

        // Lock screen to landscape in full screen
        try {
          if (screen.orientation && typeof (screen.orientation as any).lock === 'function') {
            await (screen.orientation as any).lock('landscape').catch(async () => {
              await (screen.orientation as any).lock('landscape-primary').catch(() => {});
            });
          } else if ((screen as any).lockOrientation) {
            (screen as any).lockOrientation('landscape');
          } else if ((screen as any).mozLockOrientation) {
            (screen as any).mozLockOrientation('landscape');
          } else if ((screen as any).msLockOrientation) {
            (screen as any).msLockOrientation('landscape');
          }
        } catch (err) {
          console.debug('Screen orientation lock error/unsupported:', err);
        }
      } else {
        // Exit fullscreen
        await unlockOrientationPortrait();
        showNativeStatusBar();
        try {
          if (screen.orientation && typeof (screen.orientation as any).unlock === 'function') {
            (screen.orientation as any).unlock();
          } else if ((screen as any).unlockOrientation) {
            (screen as any).unlockOrientation();
          }
        } catch (e) {}

        if (document.exitFullscreen) {
          await document.exitFullscreen().catch(() => {});
        } else if ((document as any).webkitExitFullscreen) {
          await (document as any).webkitExitFullscreen().catch(() => {});
        } else if ((document as any).mozCancelFullScreen) {
          await (document as any).mozCancelFullScreen().catch(() => {});
        } else if ((document as any).msExitFullscreen) {
          await (document as any).msExitFullscreen().catch(() => {});
        }
        setIsFullscreen(false);
        onFullscreenChange?.(false);
      }
    } catch (err) {
      console.error('Error toggling fullscreen:', err);
    }
  };

  // Top Priority Back Navigation Stack: When in fullscreen, any back gesture/mouse button MUST exit fullscreen first
  useBackHandler({
    isOpen: isFullscreen,
    priority: 100,
    id: `cloaked_video_fs_${lectureId || encryptedVideoId || 'active'}`,
    onBack: () => {
      toggleFullscreen();
    },
  });

  // Safety Guard: if component transitions to mini mode while still in fullscreen, exit immediately
  useEffect(() => {
    if (isMini && (isFullscreen || isBrowserFullscreen())) {
      exitBrowserFullscreen();
      unlockOrientationPortrait().catch(() => {});
      showNativeStatusBar();
      setIsFullscreen(false);
    }
  }, [isMini, isFullscreen]);

  // Safety Guard: On unmount, ensure browser is not left trapped in fullscreen and orientation is unlocked
  useEffect(() => {
    return () => {
      if (isBrowserFullscreen()) {
        exitBrowserFullscreen();
      }
      unlockOrientationPortrait().catch(() => {});
      showNativeStatusBar();
    };
  }, []);

  // Reveal controls on desktop mouse movement if currently hidden (suppressed on mobile/touch, 2X speed, or double-tap seek)
  const handleMouseMove = () => {
    // Only execute on devices with a real mouse / hover capability (never on mobile touchscreens)
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      return;
    }
    if (is2xSpeedActiveRef.current || seekFeedbackRef.current || Date.now() - lastSeekEndTimeRef.current < 800) return;
    if (!isControlsVisibleRef.current && !isHoveringControlsRef.current) {
      showControlsForDuration(5000);
    }
  };

  // Keyboard Shortcuts for enterprise player navigation (Space, J/K/L, Arrows, F, M)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // If user is focused on an input or textarea, don't intercept
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || (activeEl as HTMLElement).isContentEditable)) {
        return;
      }

      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if (isLive) return;

      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        handleSkip(-10);
        showNoticeWithDecay('Rewind 10s', 2000);
      } else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        handleSkip(10);
        showNoticeWithDecay('Skip 10s', 2000);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume((prev) => {
          const next = Math.min(100, prev + 10);
          safeCallPlayer((p) => {
            if (p.setVolume) p.setVolume(next);
            if (isMuted) {
              setIsMuted(false);
              p.unMute?.();
            }
          });
          return next;
        });
        showNoticeWithDecay('Volume Up', 2000);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((prev) => {
          const next = Math.max(0, prev - 10);
          safeCallPlayer((p) => {
            if (p.setVolume) p.setVolume(next);
          });
          return next;
        });
        showNoticeWithDecay('Volume Down', 2000);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
        showNoticeWithDecay(isMuted ? 'Audio Unmuted' : 'Audio Muted', 2000);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLive, togglePlay, handleSkip, toggleFullscreen, toggleMute, isMuted, showNoticeWithDecay]);

  // Native Android PiP RemoteAction Play/Pause listener
  useEffect(() => {
    const handleNativePipToggle = () => {
      if (isLive) return;
      togglePlay();
    };
    window.addEventListener('nativePipTogglePlayPause', handleNativePipToggle);
    return () => window.removeEventListener('nativePipTogglePlayPause', handleNativePipToggle);
  }, [isLive, togglePlay]);

  const availableSpeeds = [0.75, 1, 1.25, 1.5, 1.75, 2];

  // Mobile App / Mobile Viewport uses YouTube-style mobile controls in portrait; Landscape & Fullscreen use Desktop Fullscreen controls
  const [isMobilePlayerUi, setIsMobilePlayerUi] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (isNativeAndroid()) return true;
    const isNarrow = window.innerWidth < 768;
    const isCoarseTabletOrPhone =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      window.innerWidth < 1024;
    return isNarrow || isCoarseTabletOrPhone;
  });

  const [isLandscapeViewport, setIsLandscapeViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.innerWidth > window.innerHeight;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const computeLayoutMode = () => {
      setIsLandscapeViewport(window.innerWidth > window.innerHeight);
      if (isNativeAndroid()) {
        setIsMobilePlayerUi(true);
        return;
      }
      const isNarrow = window.innerWidth < 768;
      const isCoarseTabletOrPhone =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches &&
        window.innerWidth < 1024;
      setIsMobilePlayerUi(isNarrow || isCoarseTabletOrPhone);
    };
    computeLayoutMode();
    window.addEventListener('resize', computeLayoutMode);
    window.addEventListener('orientationchange', computeLayoutMode);
    return () => {
      window.removeEventListener('resize', computeLayoutMode);
      window.removeEventListener('orientationchange', computeLayoutMode);
    };
  }, []);

  const useMobilePortraitUi = isMobilePlayerUi && !isFullscreen && !isLandscapeViewport;

  /** Renders the shared YouTube-style frosted Quality & Playback Speed popup card, bounded to never clip under the status bar. */
  const renderOptionsMenuPopup = (positionClass: string) => {
    if (!optionsMenuOpen) return null;
    const isLandscapeOrFullscreenMobile = isMobilePlayerUi && (isFullscreen || isLandscapeViewport);
    const popupSizeClass = useMobilePortraitUi
      ? 'w-[288px] max-w-[calc(100vw-24px)] max-h-[min(240px,calc(100vw*9/16-3.5rem))]'
      : isLandscapeOrFullscreenMobile
        ? 'w-[288px] sm:w-[310px] max-w-[calc(100vw-28px)] max-h-[min(260px,calc(100dvh-7.25rem))]'
        : 'w-64 sm:w-72 max-h-[min(320px,calc(100dvh-7rem))]';
    const scrollAreaMaxHeightClass = useMobilePortraitUi
      ? 'max-h-[min(196px,calc(100vw*9/16-6.25rem))]'
      : isLandscapeOrFullscreenMobile
        ? 'max-h-[min(205px,calc(100dvh-10.25rem))]'
        : 'max-h-60';
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        className={`absolute ${positionClass} bg-black/45 backdrop-blur-md rounded-2xl border border-white/15 p-2 sm:p-2.5 ${popupSizeClass} flex flex-col z-50 animate-in fade-in zoom-in-95 text-white select-none shadow-[0_8px_32px_rgba(0,0,0,0.45)] overflow-hidden [text-shadow:0_1px_2px_rgba(0,0,0,0.85)]`}
      >
        {/* MAIN VIEW (YouTube Frosted Card: Playback speed & Quality) */}
        {optionsView === 'main' && (
          <div className="space-y-0.5">
            {/* Playback Speed */}
            <button
              type="button"
              style={{ touchAction: 'manipulation' }}
              onClick={() => setOptionsView('speed')}
              className="w-full text-left px-3 py-2 sm:py-2.5 rounded-xl text-xs sm:text-[13px] font-medium transition flex items-center justify-between gap-3 hover:bg-white/12 active:bg-white/15 border-none outline-none cursor-pointer text-white"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Gauge className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white/90 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">Playback speed</span>
              </div>
              <div className="flex items-center gap-1 text-white/80 text-xs shrink-0">
                <span>{playbackSpeed === 1 ? 'Normal' : `${playbackSpeed}x`}</span>
                <ChevronRight className="w-4 h-4 text-white/70 shrink-0" aria-hidden="true" />
              </div>
            </button>

            {/* Video Quality */}
            <button
              type="button"
              style={{ touchAction: 'manipulation' }}
              onClick={() => {
                try {
                  const levels = playerRef.current?.getAvailableQualityLevels?.();
                  if (Array.isArray(levels) && levels.length > 0) {
                    setAvailableQualityLevels(levels);
                  }
                } catch {}
                setOptionsView('quality');
              }}
              className="w-full text-left px-3 py-2 sm:py-2.5 rounded-xl text-xs sm:text-[13px] font-medium transition flex items-center justify-between gap-3 hover:bg-white/12 active:bg-white/15 border-none outline-none cursor-pointer text-white"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <SlidersHorizontal className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white/90 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">Quality</span>
              </div>
              <div className="flex items-center gap-1 text-white/80 text-xs shrink-0">
                <span className="truncate max-w-[130px] sm:max-w-[150px]">
                  {currentQuality.replace(' (Best Quality)', '')}
                </span>
                <ChevronRight className="w-4 h-4 text-white/70 shrink-0" aria-hidden="true" />
              </div>
            </button>
          </div>
        )}

        {/* SPEED SUB-MENU */}
        {optionsView === 'speed' && (
          <div className="flex flex-col min-h-0 flex-1 space-y-0.5">
            <div className="px-1 pb-1 text-xs sm:text-[13px] font-semibold text-white border-b border-white/10 flex items-center space-x-1.5 shrink-0">
              <button
                type="button"
                style={{ touchAction: 'manipulation' }}
                onClick={() => setOptionsView('main')}
                className="p-0.5 rounded-full hover:bg-white/15 text-white/80 hover:text-white bg-transparent border-none cursor-pointer"
                aria-label="Back to settings"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span>Playback speed</span>
            </div>
            <div
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
              style={{ touchAction: 'pan-y', overscrollBehaviorY: 'contain' }}
              className={`overflow-y-auto space-y-0.5 pt-0.5 pr-0.5 scrollbar-thin ${scrollAreaMaxHeightClass}`}
            >
              {availableSpeeds.map((spd) => (
                <button
                  type="button"
                  key={spd}
                  style={{ touchAction: 'manipulation' }}
                  onClick={() => {
                    handleSpeedChange(spd);
                    setOptionsMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 ${useMobilePortraitUi ? 'py-1.5' : 'py-2'} text-xs rounded-xl transition flex items-center justify-between border-none outline-none cursor-pointer ${
                    playbackSpeed === spd
                      ? 'bg-white/15 text-white font-semibold'
                      : 'text-white/85 hover:bg-white/10'
                  }`}
                >
                  <span>{spd === 1 ? 'Normal' : `${spd}x`}</span>
                  {playbackSpeed === spd && <Check className="w-3.5 h-3.5 text-[#60a5fa] stroke-[2.5] shrink-0" />}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* QUALITY SUB-MENU */}
        {optionsView === 'quality' && (
          <div className="flex flex-col min-h-0 flex-1 space-y-0.5">
            <div className="px-1 pb-1 text-xs sm:text-[13px] font-semibold text-white border-b border-white/10 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={() => setOptionsView('main')}
                  className="p-0.5 rounded-full hover:bg-white/15 text-white/80 hover:text-white bg-transparent border-none cursor-pointer"
                  aria-label="Back to settings"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span>Quality</span>
              </div>
            </div>
            <div
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
              style={{ touchAction: 'pan-y', overscrollBehaviorY: 'contain' }}
              className={`overflow-y-auto space-y-0.5 pt-0.5 pr-0.5 scrollbar-thin ${scrollAreaMaxHeightClass}`}
            >
              {visibleQualityOptions.map((q) => {
                const isSelected =
                  currentQuality === q.label ||
                  (q.value === 'default' && currentQuality.startsWith('Auto'));
                return (
                  <button
                    type="button"
                    key={q.value}
                    style={{ touchAction: 'manipulation' }}
                    onClick={() => {
                      handleQualityChange(q);
                    }}
                    className={`w-full text-left px-2.5 ${useMobilePortraitUi ? 'py-1.5' : 'py-2'} text-xs rounded-xl transition flex items-center justify-between border-none outline-none cursor-pointer ${
                      isSelected
                        ? 'bg-white/15 text-white font-semibold'
                        : 'text-white/85 hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center space-x-1.5">
                      <span>{q.label}</span>
                      {q.label.includes('HD') && (
                        <span className="text-[8px] font-extrabold px-1 py-[1px] rounded bg-[#2563eb]/40 text-[#93c5fd] uppercase tracking-wider shrink-0">
                          HD
                        </span>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#60a5fa] stroke-[2.5] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Persistent Single-Instance YouTube Engine (DOM element & iframe NEVER unmount during mini/expanded transitions)
  return (
    <div
      ref={containerRef}
      onMouseMove={isMini ? undefined : handleMouseMove}
      style={{
        WebkitFontSmoothing: 'antialiased',
        touchAction: 'manipulation',
      }}
      className={`relative w-full bg-black ${
        useMobilePortraitUi && !isMini && !isFullscreen ? 'overflow-x-clip overflow-y-visible' : 'overflow-hidden'
      } border-none select-none transition-all duration-200 ${
        isInNativePip
          ? '!fixed !inset-0 !z-[9999999] !w-screen !h-screen !rounded-none flex items-center justify-center'
          : isFullscreen
            ? externalFullscreenContainerRef?.current
              ? 'h-full w-full aspect-auto rounded-none flex items-center justify-center'
              : '!fixed !inset-0 !z-[999999] !w-screen !h-[100dvh] !rounded-none flex items-center justify-center'
            : isMini
              ? 'h-full w-full rounded-none'
              : 'w-full h-full aspect-video rounded-none lg:rounded-3xl shadow-none group'
      }`}
    >
      {/* 1. HD Scaled YouTube Iframe Engine (Adapts cleanly to UI & device width without artificial zoom distortion) */}
      {authStatus === 'authorized' && (
        <div
          className={`absolute inset-0 w-full h-full overflow-hidden flex items-center justify-center select-none bg-black ${
            IS_IOS_DEVICE && !hasEverPlayed && !isMini ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div
            className={`relative flex items-center justify-center w-full h-full ${
              IS_IOS_DEVICE && !hasEverPlayed && !isMini ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
            style={{
              width: '100%',
              height: '100%',
              minWidth: '100%',
              minHeight: '100%',
              transform: 'none',
              transformOrigin: 'center center',
            }}
          >
            <div
              id={playerContainerId.current}
              className={`w-full h-full [&>iframe]:w-full [&>iframe]:h-full ${
                IS_IOS_DEVICE && !hasEverPlayed && !isMini
                  ? 'pointer-events-auto [&>iframe]:pointer-events-auto [&_iframe]:pointer-events-auto'
                  : 'pointer-events-none [&>iframe]:pointer-events-none [&_iframe]:pointer-events-none'
              }`}
            />
          </div>
          {/* On iOS before first play, keep corner shields over "Watch on YouTube" & share icon while allowing center play tap */}
          {IS_IOS_DEVICE && !hasEverPlayed && !isMini && (
            <>
              <div
                className="absolute top-0 inset-x-0 h-14 z-25 pointer-events-auto bg-transparent"
                onClick={(e) => e.stopPropagation()}
              />
              <div
                className="absolute bottom-0 right-0 w-44 h-14 z-25 pointer-events-auto bg-transparent"
                onClick={(e) => e.stopPropagation()}
              />
            </>
          )}
        </div>
      )}

      {/* 1a. Miniplayer Paused / Pre-playback Clean Poster Cover (Completely eliminates YouTube's paused title bleed, avatar, and native huge play icon) */}
      {isMini && !isFullscreen && authStatus === 'authorized' && (!isPlaying || !hasEverPlayed) && (
        <div className="absolute inset-0 z-20 bg-black flex items-center justify-center overflow-hidden pointer-events-none">
          {activePosterImage ? (
            <img
              src={activePosterImage}
              alt={title}
              onError={(e) => {
                e.currentTarget.src = '/assets/default-course-banner.png';
              }}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-slate-900 flex items-center justify-center">
              <span className="text-[10px] text-slate-400 font-bold">{title.slice(0, 1)}</span>
            </div>
          )}
        </div>
      )}




      {/* 1d. Forensic Dynamic Moving Watermark Overlay (100% Transparent, Ultra-Smooth Continuous Glide, 0 Distraction) */}
      {securitySettings?.enableDynamicWatermark !== false && (
        <div
          id="cloaked-player-dynamic-watermark"
          className={`absolute pointer-events-none select-none z-35 font-medium tabular-nums text-white/30 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] flex flex-col items-center text-center leading-tight tracking-wider scale-85 sm:scale-100 ${
            isMini && !isFullscreen ? 'scale-70 origin-top-left' : ''
          }`}
          style={{
            top: `${watermarkPos.top}%`,
            left: `${watermarkPos.left}%`,
            transform: 'translate(-50%, -50%)',
            transition: 'top 8500ms cubic-bezier(0.4, 0, 0.2, 1), left 8500ms cubic-bezier(0.4, 0, 0.2, 1)',
            willChange: 'top, left',
          }}
        >
          <span className="text-[8.5px] sm:text-[11px] font-bold tracking-wider text-white/35">
            {user?.name || `${APP_BRAND.name} Student`}
          </span>
          <span className="text-[7.5px] sm:text-[9.5px] font-medium tracking-wide text-white/30">
            {user?.email || user?.phone || `UID: ${user?.id ? user.id.slice(0, 8).toUpperCase() : 'STUDENT'}`}
          </span>
          <span className="text-[6.5px] sm:text-[8.5px] tracking-widest uppercase text-white/25">
            ID: {playbackToken?.token ? playbackToken.token.slice(0, 8).toUpperCase() : (user?.id ? user.id.slice(0, 8).toUpperCase() : 'SECURE')}
          </span>
        </div>
      )}

      {(!isMini || isFullscreen) && (
        <>



      {/* 1e. Focus Loss Blackout Shield */}
      {isWindowObscured && securitySettings?.enableDrmScreenProtection && isPlaying && (
        <div className="absolute inset-0 z-45 bg-black/95 backdrop-blur-2xl flex flex-col items-center justify-center p-6 text-center text-white select-none animate-in fade-in duration-200">
          <div className="w-12 h-12 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center mb-3">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h3 className="text-sm sm:text-base font-bold text-white mb-1">
            Playback Paused
          </h3>
          <p className="text-xs text-slate-300 max-w-xs leading-relaxed">
            Click or return to this window to continue watching.
          </p>
        </div>
      )}

      {/* 1f. Network Proxy / VPN Pause Overlay */}
      {isProxyVpnDetected && (
        <div className="absolute inset-0 z-50 bg-black/95 backdrop-blur-2xl flex flex-col items-center justify-center p-6 text-center text-white select-none animate-in fade-in duration-200">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-4">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h3 className="text-base sm:text-lg font-bold text-white mb-2">
            Playback Paused
          </h3>
          <p className="text-xs sm:text-sm text-slate-300 max-w-sm mb-5 leading-relaxed">
            Please turn off any VPN or proxy on your device, then tap below to continue watching.
          </p>
          <button
            onClick={() => {
              const active = Boolean((window as any).__ELEVATE_NETWORK_SECURITY?.isProxyOrVpnActive);
              setIsProxyVpnDetected(active);
              if (!active) {
                showNoticeWithDecay('Resuming stream...', 3000);
              }
            }}
            className="px-5 py-2.5 rounded-xl bg-white text-black font-semibold text-xs sm:text-sm hover:bg-zinc-200 active:scale-95 transition-all shadow-md"
          >
            Check &amp; Resume
          </button>
        </div>
      )}

      {/* 1c. Access Denied (403 Forbidden) Theft Deterrent Screen */}
      {authStatus === 'denied' && (
        <div className="absolute inset-0 z-40 bg-slate-950 flex flex-col items-center justify-center p-6 text-center text-white select-none">
          <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mb-3">
            <Lock className="w-8 h-8" />
          </div>
          <h3 className="text-base sm:text-lg font-bold text-red-400 mb-1">Batch Access Required</h3>
          <p className="text-xs text-slate-300 max-w-sm mb-4 leading-relaxed">
            {authError || 'Your account is not enrolled in this batch. Content theft prevention is active.'}
          </p>
          <span className="text-[10px] font-medium tabular-nums text-slate-400 bg-slate-900 px-3 py-1 rounded-full border border-slate-800">
            HTTP 403 Forbidden (Anti-Piracy Gateway)
          </span>
        </div>
      )}

      {/* 1d. Active DevTools / Screen Inspection Detected Overlay */}
      {isDevToolsOpen && (
        <div className="absolute inset-0 z-50 bg-black/98 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center text-white select-none animate-in fade-in">
          <div className="w-16 h-16 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center mb-3 shadow-lg">
            <ShieldAlert className="w-8 h-8" />
          </div>
          <h3 className="text-base sm:text-lg font-bold text-red-400 mb-1">Developer Tools / Screen Inspection Detected</h3>
          <p className="text-xs text-slate-300 max-w-sm mb-4 leading-relaxed">
            Video playback and streaming are securely halted to protect educator copyright. Please close Developer Tools or inspection windows to resume watching.
          </p>
          <div className="flex items-center space-x-2 text-[10px] font-medium text-slate-300 bg-slate-900/90 px-3 py-1 rounded-full border border-slate-800 mb-4">
            <span>Security Shield: Active</span>
          </div>

          <button
            onClick={() => setIsDevToolsOpen(false)}
            className="px-5 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-bold shadow-lg hover:opacity-95 active:scale-95 transition border-none cursor-pointer"
          >
            Dismiss & Resume Playback
          </button>
        </div>
      )}

      {/* 2. Full-Screen Gestures: Double-Tap Seek (±10s/±20s/±30s) & Hold for 2X Speed Surface */}
      <div
        onTouchStart={handleSurfaceTouchStart}
        onTouchMove={handleSurfaceTouchMove}
        onTouchEnd={handleSurfaceTouchEnd}
        onTouchCancel={handleSurfaceTouchEnd}
        onMouseDown={handleSurfaceMouseDown}
        onMouseMove={handleSurfaceMouseMove}
        onMouseUp={handleSurfaceMouseUp}
        onMouseLeave={handleSurfaceMouseLeave}
        onClick={handleSurfaceClick}
        className={`absolute inset-0 z-20 flex select-none cursor-pointer bg-transparent ${
          IS_IOS_DEVICE && !hasEverPlayed && !isMini ? 'pointer-events-none' : 'pointer-events-auto'
        }`}
        style={{ touchAction: 'none' }}
      >
        {/* Left 35%: double-tap rewind feedback (Ringless Minimal Modern UI) */}
        <div className="relative w-[35%] h-full flex items-center justify-center pointer-events-none overflow-hidden">
          {seekFeedback?.side === 'left' && (
            <>
              {/* YouTube-style soft side ripple without harsh rings */}
              <div className="absolute inset-y-0 left-0 w-full bg-white/10 rounded-r-full animate-in fade-in duration-150" />
              <div className="relative flex flex-col items-center justify-center select-none animate-in fade-in zoom-in-90 duration-150">
                <div className="flex items-center text-white drop-shadow-sm">
                  <ChevronLeft className="w-8 h-8 stroke-[2.5] -mr-3.5 animate-pulse" />
                  <ChevronLeft className="w-8 h-8 stroke-[2.5] -mr-3.5 animate-pulse [animation-delay:100ms]" />
                  <ChevronLeft className="w-8 h-8 stroke-[2.5] animate-pulse [animation-delay:200ms]" />
                </div>
                <span className="mt-2 text-xs sm:text-sm font-medium text-white tracking-wide drop-shadow-sm">
                  {seekFeedback.seconds} seconds
                </span>
              </div>
            </>
          )}
        </div>

        {/* Center 30%: direct tap to toggle */}
        <div className="relative w-[30%] h-full pointer-events-none" />

        {/* Right 35%: double-tap forward feedback (Ringless Minimal Modern UI) */}
        <div className="relative w-[35%] h-full flex items-center justify-center pointer-events-none overflow-hidden">
          {seekFeedback?.side === 'right' && (
            <>
              {/* YouTube-style soft side ripple without harsh rings */}
              <div className="absolute inset-y-0 right-0 w-full bg-white/10 rounded-l-full animate-in fade-in duration-150" />
              <div className="relative flex flex-col items-center justify-center select-none animate-in fade-in zoom-in-90 duration-150">
                <div className="flex items-center text-white drop-shadow-sm">
                  <ChevronRight className="w-8 h-8 stroke-[2.5] animate-pulse [animation-delay:200ms]" />
                  <ChevronRight className="w-8 h-8 stroke-[2.5] -ml-3.5 animate-pulse [animation-delay:100ms]" />
                  <ChevronRight className="w-8 h-8 stroke-[2.5] -ml-3.5 animate-pulse" />
                </div>
                <span className="mt-2 text-xs sm:text-sm font-medium text-white tracking-wide drop-shadow-sm">
                  {seekFeedback.seconds} seconds
                </span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* 2b. 2X Speed Floating Indicator (auto-hides after 3s of continuous hold; transient lock/restore confirmation) */}
      {is2xSpeedActive && is2xTagVisible && (
        <div className="absolute top-4 left-1/2 transform -translate-x-1/2 z-40 bg-black/80 backdrop-blur-md text-white text-xs sm:text-sm font-medium px-4 py-1.5 rounded-full border-none flex items-center space-x-2 shadow-none animate-in fade-in zoom-in-95 duration-150 pointer-events-none select-none">
          {hold2xModeRef.current === 'unlock' ? (
            <>
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <span className="tracking-wide">Slide ↑ for 1×</span>
            </>
          ) : (
            <>
              <FastForward className="w-4 h-4 text-amber-400 fill-current animate-pulse" />
              <span className="tracking-wide">2× Speed</span>
            </>
          )}
        </div>
      )}

      {!is2xSpeedActive && speedTransientBadge && (
        <div className="absolute top-4 left-1/2 transform -translate-x-1/2 z-40 bg-black/80 backdrop-blur-md text-white text-xs sm:text-sm font-medium px-4 py-1.5 rounded-full border-none flex items-center space-x-2 shadow-none animate-in fade-in zoom-in-95 duration-150 pointer-events-none select-none">
          {speedTransientBadge.kind === 'lock' ? (
            <Lock className="w-3.5 h-3.5 text-amber-400" />
          ) : (
            <Gauge className="w-3.5 h-3.5 text-[#60a5fa]" />
          )}
          <span className="tracking-wide">{speedTransientBadge.text}</span>
        </div>
      )}

      {/* 3. Top Header Bar */}
      {(!isMini || isFullscreen) && !isInNativePip && (
        <div
          className={`absolute top-0 inset-x-0 z-30 ${
            isMobilePlayerUi
              ? `${isFullscreen || isLandscapeViewport ? 'pt-[max(0.75rem,env(safe-area-inset-top,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))]' : 'px-3 pt-2.5'} pb-7 bg-gradient-to-b from-black/75 via-black/35 to-transparent flex items-center justify-between gap-3 transition-opacity duration-300 pointer-events-none`
              : 'px-3 pt-3 pb-8 sm:px-5 sm:pt-4 sm:pb-10 bg-gradient-to-b from-black/75 via-black/35 to-transparent flex items-center justify-between gap-3 transition-opacity duration-300'
          } ${
            !is2xSpeedActive && !seekFeedback && (isControlsVisible || (isMobilePlayerUi && optionsMenuOpen))
              ? isMobilePlayerUi
                ? 'opacity-100'
                : 'opacity-100 pointer-events-auto'
              : 'opacity-0 pointer-events-none'
          }`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className={`flex items-center gap-2.5 min-w-0 flex-1 ${
              isMobilePlayerUi && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen)
                ? 'pointer-events-auto'
                : isMobilePlayerUi
                  ? 'pointer-events-none'
                  : ''
            }`}
          >
            {onMinimize && !isFullscreen && (
              <button
                type="button"
                style={{ touchAction: 'manipulation' }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                    return;
                  }
                  onMinimize();
                }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  lastTouchHandledTimeRef.current = Date.now();
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  lastTouchHandledTimeRef.current = Date.now();
                  onMinimize();
                }}
                className="w-8 h-8 sm:w-9 sm:h-9 bg-transparent hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] rounded-full active:scale-95 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-none select-none shrink-0"
                title="Minimize to MiniPlayer"
                aria-label="Minimize to MiniPlayer"
              >
                <ChevronDown className="w-5 h-5 stroke-[2.5]" aria-hidden="true" />
              </button>
            )}
            {isLive && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wider shadow-md shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                <span>LIVE</span>
              </span>
            )}
          </div>

          {/* Mobile Portrait Only Top-Right Utilities (CC & Settings for VOD; PiP & Chat for Live) */}
          {useMobilePortraitUi && (
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className={`flex items-center gap-1 shrink-0 ${
                !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {!isLive && (
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                      return;
                    }
                    toggleCaptions();
                    showControlsForDuration(5000);
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    lastTouchHandledTimeRef.current = Date.now();
                  }}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    lastTouchHandledTimeRef.current = Date.now();
                    toggleCaptions();
                    showControlsForDuration(5000);
                  }}
                  className={`relative w-8 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center font-bold text-xs select-none bg-transparent hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                    captionsEnabled ? 'text-white' : 'text-white/90'
                  }`}
                  title={captionsEnabled ? 'Turn off captions (c)' : 'Turn on captions (c)'}
                  aria-label={captionsEnabled ? 'Turn off captions' : 'Turn on captions'}
                  aria-pressed={captionsEnabled}
                >
                  <span className="tracking-tighter font-mono text-[11px] leading-none">CC</span>
                  {captionsEnabled && (
                    <span className="absolute bottom-1 left-2 right-2 h-[2px] rounded-full bg-red-500" />
                  )}
                </button>
              )}

              {!isLive && (
                <div className="relative" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    style={{ touchAction: 'manipulation' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                        return;
                      }
                      setOptionsMenuOpen((prev) => !prev);
                      setOptionsView('main');
                    }}
                    onTouchStart={(e) => {
                      e.stopPropagation();
                      lastTouchHandledTimeRef.current = Date.now();
                    }}
                    onTouchEnd={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      lastTouchHandledTimeRef.current = Date.now();
                      setOptionsMenuOpen((prev) => !prev);
                      setOptionsView('main');
                    }}
                    className={`w-8 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                      optionsMenuOpen
                        ? 'bg-white/20 text-white'
                        : 'bg-transparent hover:bg-white/15 text-white/95'
                    }`}
                    title="Options (Quality & Speed)"
                    aria-label="Player settings (Quality and Speed)"
                    aria-expanded={optionsMenuOpen}
                  >
                    <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
                  </button>

                  {renderOptionsMenuPopup('top-10 right-0')}
                </div>
              )}

              {isLive && !isNativeAndroid() && !isMini && !isFullscreen && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleWebPip();
                  }}
                  className="w-8 h-8 rounded-full bg-transparent hover:bg-white/15 text-white border-none transition outline-none cursor-pointer flex items-center justify-center drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                  title="Floating Picture-in-Picture"
                  aria-label="Floating Picture-in-Picture"
                >
                  <PictureInPicture2 className="w-4 h-4" aria-hidden="true" />
                </button>
              )}

              {isLive && isFullscreen && onToggleChat && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleChat();
                  }}
                  className={`w-8 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                    isChatOpen
                      ? 'bg-white/20 text-white'
                      : 'bg-transparent hover:bg-white/15 text-white'
                  }`}
                  title={isChatOpen ? 'Hide Live Chat' : 'Show Live Chat'}
                  aria-label={isChatOpen ? 'Hide Live Chat' : 'Show Live Chat'}
                >
                  <MessageSquare className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* 4. Center Play/Pause Floating Control (Hidden in Live Mode; works on both Mobile & Desktop) */}
      {!isLive &&
        !is2xSpeedActive &&
        !seekFeedback &&
        isControlsVisible &&
        !isBufferingOrStarting &&
        isPlayerReady &&
        authStatus === 'authorized' &&
        !(IS_IOS_DEVICE && !hasEverPlayed && !isMini) && (
        <div
          className="absolute inset-0 z-22 flex items-center justify-center pointer-events-none bg-transparent"
        >
          <button
            type="button"
              style={{ touchAction: 'manipulation' }}
              onClick={(e) => {
                e.stopPropagation();
                if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                  return;
                }
                togglePlay();
                showControlsForDuration(5000);
              }}
              onTouchStart={(e) => {
                e.stopPropagation();
                if (e.touches[0]) {
                  buttonTouchOriginRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }
                lastTouchHandledTimeRef.current = Date.now();
                lastControlsRevealedAt.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchEnd={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const origin = buttonTouchOriginRef.current;
                buttonTouchOriginRef.current = null;
                if (origin && e.changedTouches[0]) {
                  const dist = Math.hypot(
                    e.changedTouches[0].clientX - origin.x,
                    e.changedTouches[0].clientY - origin.y
                  );
                  if (dist > 28) return;
                }
                lastTouchHandledTimeRef.current = Date.now();
                lastControlsRevealedAt.current = Date.now();
                togglePlay();
                showControlsForDuration(5000);
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              className={`${
                isMobilePlayerUi
                  ? 'w-[60px] h-[60px]'
                  : 'w-[60px] h-[60px] sm:w-[64px] sm:h-[64px]'
              } bg-black/60 hover:bg-black/75 backdrop-blur-md rounded-full text-white flex items-center justify-center border-none outline-none active:scale-95 transition-all duration-150 cursor-pointer pointer-events-auto shadow-none select-none`}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
            >
              {isPlaying ? (
                <svg className={`${isMobilePlayerUi ? 'w-11 h-11' : 'w-11 h-11 sm:w-12 sm:h-12'} fill-current`} viewBox="0 0 36 36" aria-hidden="true">
                  <path d="M 12,26 16,26 16,10 12,10 z M 20,26 24,26 24,10 20,10 z" />
                </svg>
              ) : (
                <svg className={`${isMobilePlayerUi ? 'w-11 h-11' : 'w-11 h-11 sm:w-12 sm:h-12'} fill-current`} viewBox="0 0 36 36" aria-hidden="true">
                  <path d="M 12,26 25,18 12,10 z" />
                </svg>
              )}
            </button>
        </div>
      )}

      {/* 4b. Live Stream Recovery Play Button (Shown ONLY if live stream accidentally stopped/paused) */}
      {isLive &&
        isLiveStopped &&
        !isInNativePip &&
        !isBufferingOrStarting &&
        isPlayerReady &&
        authStatus === 'authorized' && (
        <div
          className="absolute inset-0 z-25 flex items-center justify-center pointer-events-none bg-black/20"
        >
          <button
            type="button"
            style={{ touchAction: 'manipulation' }}
            onClick={(e) => {
              e.stopPropagation();
              if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                return;
              }
              handleLiveEdgeResume();
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              lastTouchHandledTimeRef.current = Date.now();
            }}
            onTouchEnd={(e) => {
              e.preventDefault();
              e.stopPropagation();
              lastTouchHandledTimeRef.current = Date.now();
              handleLiveEdgeResume();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-zinc-950/90 text-white flex items-center justify-center border-none outline-none hover:scale-105 active:scale-95 transition-all duration-150 cursor-pointer pointer-events-auto shadow-lg"
            title="Resume Live Stream"
            aria-label="Resume Live Stream"
          >
            <Play className="w-7 h-7 sm:w-8 sm:h-8 fill-current ml-1" />
          </button>
        </div>
      )}

      {/* 5. Status Toast Notification */}
      {securityNotice && (
        <div className="absolute top-16 left-1/2 transform -translate-x-1/2 z-40 bg-[var(--md-sys-color-inverse-surface)] text-[var(--md-sys-color-inverse-on-surface)] font-semibold px-4 py-2 rounded-full shadow-2xl flex items-center space-x-2 text-xs animate-in fade-in zoom-in-95 border-none">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          <span>{securityNotice}</span>
        </div>
      )}

      {/* 6. CUSTOM BOTTOM CONTROL BAR: Mobile Portrait YouTube edge-flush UI vs Desktop / Landscape Fullscreen Frosted Style */}
      {useMobilePortraitUi ? (
        <div
          className={`absolute bottom-0 inset-x-0 z-30 pt-10 bg-gradient-to-t from-black/80 via-black/35 to-transparent transition-opacity duration-300 flex flex-col justify-end pointer-events-none ${
            !isInNativePip && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {/* Mobile Fullscreen Milestones Strip (Portrait inline stays uncluttered like YouTube mobile) */}
          {!isLive && isFullscreen && milestones && milestones.length > 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className={`flex items-center space-x-1.5 overflow-x-auto px-3 pb-2 scrollbar-none ${
                !isInNativePip && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {milestones.map((m) => {
                const isPassed = currentTime >= m.seconds;
                return (
                  <button
                    type="button"
                    key={m.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      safeCallPlayer((p) => {
                        if (p.seekTo) {
                          p.seekTo(m.seconds, true);
                          p.playVideo?.();
                          isPlayingRef.current = true;
                          setIsPlaying(true);
                          onPlayStateChangeRef.current?.(true);
                          setCurrentTime(m.seconds);
                        }
                      });
                    }}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold whitespace-nowrap transition flex items-center space-x-1 border-none outline-none cursor-pointer ${
                      isPassed
                        ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]'
                        : 'bg-white/15 text-slate-300 hover:bg-white/25'
                    }`}
                  >
                    <Flag className="w-2.5 h-2.5" />
                    <span>{m.title}</span>
                    <span className="font-mono text-[9px] opacity-75">({formatDuration(m.seconds)})</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Mobile Bottom Row: Left Transparent Time Count & Right Fullscreen (CC & Settings are top-right in portrait) */}
          <div
            className={`relative z-20 px-3 ${isLive ? 'pb-3' : 'pb-3.5'} flex items-center justify-between gap-2 text-white`}
          >
            {isLive ? (
              <div />
            ) : (
              <div
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                className={`inline-flex items-center px-1 py-0.5 bg-transparent border-none text-[11.5px] font-semibold tabular-nums text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] select-none cursor-default whitespace-nowrap ${
                  !isInNativePip && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <span>{formatDuration(currentTime)}</span>
                <span className="mx-1 text-white/65">/</span>
                <span className="text-white/85">{formatDuration(duration)}</span>
              </div>
            )}

            {/* Mobile Bottom-Right Cluster: Only Fullscreen in Portrait; CC & Settings shown here only in Landscape/Fullscreen */}
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className={`flex items-center gap-1 shrink-0 ${
                !isInNativePip && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {!isLive && !useMobilePortraitUi && (
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                      return;
                    }
                    toggleCaptions();
                    showControlsForDuration(5000);
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    lastTouchHandledTimeRef.current = Date.now();
                  }}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    lastTouchHandledTimeRef.current = Date.now();
                    toggleCaptions();
                    showControlsForDuration(5000);
                  }}
                  className={`relative w-8 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center font-bold text-xs select-none bg-transparent hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                    captionsEnabled ? 'text-white' : 'text-white/90'
                  }`}
                  title={captionsEnabled ? 'Turn off captions (c)' : 'Turn on captions (c)'}
                  aria-label={captionsEnabled ? 'Turn off captions' : 'Turn on captions'}
                  aria-pressed={captionsEnabled}
                >
                  <span className="tracking-tighter font-mono text-[11px] leading-none">CC</span>
                  {captionsEnabled && (
                    <span className="absolute bottom-1 left-2 right-2 h-[2px] rounded-full bg-red-500" />
                  )}
                </button>
              )}

              {!isLive && !useMobilePortraitUi && (
                <div className="relative" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    style={{ touchAction: 'manipulation' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                        return;
                      }
                      setOptionsMenuOpen((prev) => !prev);
                      setOptionsView('main');
                    }}
                    onTouchStart={(e) => {
                      e.stopPropagation();
                      lastTouchHandledTimeRef.current = Date.now();
                    }}
                    onTouchEnd={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      lastTouchHandledTimeRef.current = Date.now();
                      setOptionsMenuOpen((prev) => !prev);
                      setOptionsView('main');
                    }}
                    className={`w-8 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                      optionsMenuOpen
                        ? 'bg-white/20 text-white'
                        : 'bg-transparent hover:bg-white/15 text-white/95'
                    }`}
                    title="Options (Quality & Speed)"
                    aria-label="Player settings (Quality and Speed)"
                    aria-expanded={optionsMenuOpen}
                  >
                    <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
                  </button>

                  {renderOptionsMenuPopup('bottom-10 -right-10')}
                </div>
              )}

              <button
                type="button"
                style={{ touchAction: 'manipulation' }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                    return;
                  }
                  toggleFullscreen();
                }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  if (e.touches[0]) {
                    buttonTouchOriginRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                  }
                  lastTouchHandledTimeRef.current = Date.now();
                  lastControlsRevealedAt.current = Date.now();
                }}
                onTouchEnd={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const origin = buttonTouchOriginRef.current;
                  buttonTouchOriginRef.current = null;
                  if (origin && e.changedTouches[0]) {
                    const dist = Math.hypot(
                      e.changedTouches[0].clientX - origin.x,
                      e.changedTouches[0].clientY - origin.y
                    );
                    if (dist > 28) return;
                  }
                  lastTouchHandledTimeRef.current = Date.now();
                  lastControlsRevealedAt.current = Date.now();
                  toggleFullscreen();
                  showControlsForDuration(5000);
                }}
                className="w-8 h-8 rounded-full bg-transparent hover:bg-white/15 active:scale-95 text-white border-none transition outline-none cursor-pointer flex items-center justify-center select-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-[18px] h-[18px]" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-[18px] h-[18px]" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Mobile Bottom-Edge Royal Blue Streaming Length Line (Sits flush at 0px bottom edge) */}
          {!isLive && (
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                e.stopPropagation();
                setIsScrubbing(true);
                lastTouchHandledTimeRef.current = Date.now();
                lastControlsRevealedAt.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchMove={(e) => {
                e.stopPropagation();
                lastTouchHandledTimeRef.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                setIsScrubbing(false);
                lastTouchHandledTimeRef.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchCancel={() => setIsScrubbing(false)}
              className={`absolute bottom-0 inset-x-0 z-10 h-6 ${
                !isInNativePip && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <div className="relative w-full h-full">
                <input
                  type="range"
                  min="0"
                  max={duration || 100}
                  step="0.5"
                  value={currentTime}
                  aria-label="Seek video timeline"
                  aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(duration)}`}
                  onChange={handleSeek}
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    setIsScrubbing(true);
                  }}
                  onMouseUp={() => setIsScrubbing(false)}
                  onPointerDown={() => setIsScrubbing(true)}
                  onPointerUp={() => setIsScrubbing(false)}
                  onPointerCancel={() => setIsScrubbing(false)}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    setIsScrubbing(true);
                    lastTouchHandledTimeRef.current = Date.now();
                    lastControlsRevealedAt.current = Date.now();
                    showControlsForDuration(5000);
                  }}
                  onTouchMove={(e) => {
                    e.stopPropagation();
                    lastTouchHandledTimeRef.current = Date.now();
                    showControlsForDuration(5000);
                  }}
                  onTouchEnd={(e) => {
                    e.stopPropagation();
                    setIsScrubbing(false);
                    lastTouchHandledTimeRef.current = Date.now();
                    showControlsForDuration(5000);
                  }}
                  onTouchCancel={() => setIsScrubbing(false)}
                  style={{
                    '--slider-progress': `${
                      duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0
                    }%`,
                  } as React.CSSProperties}
                  className={`elevate-yt-seekbar absolute inset-x-0 ${
                    isFullscreen ? '-bottom-[10px]' : '-bottom-[14.5px]'
                  } z-10 ${isScrubbing ? 'is-scrubbing' : ''}`}
                />

                {duration > 0 &&
                  milestones.map((m) => {
                    const leftPercent = Math.min(100, Math.max(0, (m.seconds / duration) * 100));
                    return (
                      <div
                        key={m.id}
                        style={{ left: `${leftPercent}%` }}
                        title={`${m.title} (${formatDuration(m.seconds)})`}
                        className={`absolute ${
                          isFullscreen ? 'bottom-[5px]' : 'bottom-[0px]'
                        } w-1 h-1.5 bg-amber-300/95 rounded-full pointer-events-none z-20`}
                      />
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => {
            e.stopPropagation();
            lastTouchHandledTimeRef.current = Date.now();
            lastControlsRevealedAt.current = Date.now();
            if (isPlayingRef.current) {
              showControlsForDuration(5000);
            }
          }}
          onTouchMove={(e) => {
            e.stopPropagation();
            lastTouchHandledTimeRef.current = Date.now();
          }}
          onTouchEnd={(e) => {
            e.stopPropagation();
            lastTouchHandledTimeRef.current = Date.now();
            if (isPlayingRef.current) {
              showControlsForDuration(5000);
            }
          }}
          onMouseEnter={() => {
            if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
              return;
            }
            setIsHoveringControls(true);
            isHoveringControlsRef.current = true;
            setIsControlsVisible(true);
            isControlsVisibleRef.current = true;
            if (controlsTimeoutRef.current) {
              clearTimeout(controlsTimeoutRef.current);
              controlsTimeoutRef.current = null;
            }
          }}
          onMouseLeave={() => {
            if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
              return;
            }
            setIsHoveringControls(false);
            isHoveringControlsRef.current = false;
            if (isPlayingRef.current) {
              showControlsForDuration(5000);
            }
          }}
          className={`absolute bottom-0 inset-x-0 z-30 pt-8 sm:pt-10 ${
            isMobilePlayerUi && (isFullscreen || isLandscapeViewport)
              ? 'pb-[max(0.85rem,env(safe-area-inset-bottom,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))]'
              : 'px-4 sm:px-6 pb-3 sm:pb-3.5'
          } bg-gradient-to-t from-black/85 via-black/40 to-transparent transition-opacity duration-300 flex flex-col space-y-1 ${
            !isInNativePip && !is2xSpeedActive && !seekFeedback && (isControlsVisible || optionsMenuOpen) ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* TIMELINE MILESTONES (Topic Breakpoints) STRIP */}
          {!isLive && milestones && milestones.length > 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`${isFullscreen ? 'flex' : 'hidden sm:flex'} items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-none`}
            >
              {milestones.map((m) => {
                const isPassed = currentTime >= m.seconds;
                return (
                  <button
                    type="button"
                    key={m.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      safeCallPlayer((p) => {
                        if (p.seekTo) {
                          p.seekTo(m.seconds, true);
                          p.playVideo?.();
                          isPlayingRef.current = true;
                          setIsPlaying(true);
                          onPlayStateChangeRef.current?.(true);
                          setCurrentTime(m.seconds);
                        }
                      });
                    }}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold whitespace-nowrap transition flex items-center space-x-1 border-none outline-none cursor-pointer ${
                      isPassed
                        ? 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]'
                        : 'bg-white/15 text-slate-300 hover:bg-white/25'
                    }`}
                  >
                    <Flag className="w-2.5 h-2.5" />
                    <span>{m.title}</span>
                    <span className="font-mono text-[9px] opacity-75">({formatDuration(m.seconds)})</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Scroller / Progress Bar Track (YouTube Desktop Royal Blue thin line with glowing dot; Hidden in Live Mode) */}
          {!isLive && (
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                e.stopPropagation();
                setIsScrubbing(true);
                lastTouchHandledTimeRef.current = Date.now();
                lastControlsRevealedAt.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchMove={(e) => {
                e.stopPropagation();
                lastTouchHandledTimeRef.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                setIsScrubbing(false);
                lastTouchHandledTimeRef.current = Date.now();
                showControlsForDuration(5000);
              }}
              onTouchCancel={() => setIsScrubbing(false)}
              className="relative h-5 flex items-center cursor-pointer group/scrub"
            >
              <input
                type="range"
                min="0"
                max={duration || 100}
                step="0.5"
                value={currentTime}
                aria-label="Seek video timeline"
                aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(duration)}`}
                onChange={handleSeek}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(true);
                }}
                onMouseUp={() => setIsScrubbing(false)}
                onPointerDown={() => setIsScrubbing(true)}
                onPointerUp={() => setIsScrubbing(false)}
                onPointerCancel={() => setIsScrubbing(false)}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(true);
                  lastTouchHandledTimeRef.current = Date.now();
                  lastControlsRevealedAt.current = Date.now();
                  showControlsForDuration(5000);
                }}
                onTouchMove={(e) => {
                  e.stopPropagation();
                  lastTouchHandledTimeRef.current = Date.now();
                  showControlsForDuration(5000);
                }}
                onTouchEnd={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(false);
                  lastTouchHandledTimeRef.current = Date.now();
                  showControlsForDuration(5000);
                }}
                onTouchCancel={() => setIsScrubbing(false)}
                style={{
                  '--slider-progress': `${
                    duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0
                  }%`,
                } as React.CSSProperties}
                className={`elevate-yt-seekbar relative z-10 ${isScrubbing ? 'is-scrubbing' : ''}`}
              />

              {/* Notch dots for milestones along the timeline */}
              {duration > 0 &&
                milestones.map((m) => {
                  const leftPercent = Math.min(100, Math.max(0, (m.seconds / duration) * 100));
                  return (
                    <div
                      key={m.id}
                      style={{ left: `${leftPercent}%` }}
                      title={`${m.title} (${formatDuration(m.seconds)})`}
                      className="absolute top-1/2 -translate-y-1/2 w-1 h-2 bg-amber-300/90 rounded-full pointer-events-none z-20 shadow-xs"
                    />
                  );
                })}
            </div>
          )}

          {/* YouTube Desktop Frosted Glass Pill Controls Row (No Screenshot, Autoplay, or Stretch buttons) */}
          <div
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="relative flex items-center justify-between text-white pt-1.5 pb-0.5"
          >
            {/* Left Frosted Glass Cluster: Play/Pause Circle, Volume Pill & Timestamp Pill (Hidden in Live Mode) */}
            {isLive ? (
              <div />
            ) : (
              <div className="flex items-center gap-2">
                {/* Play / Pause Frosted Circle */}
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (Date.now() - lastTouchHandledTimeRef.current < 900) {
                      return;
                    }
                    togglePlay();
                  }}
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    if (e.touches[0]) {
                      buttonTouchOriginRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
                    }
                    lastTouchHandledTimeRef.current = Date.now();
                    lastControlsRevealedAt.current = Date.now();
                  }}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const origin = buttonTouchOriginRef.current;
                    buttonTouchOriginRef.current = null;
                    if (origin && e.changedTouches[0]) {
                      const dist = Math.hypot(
                        e.changedTouches[0].clientX - origin.x,
                        e.changedTouches[0].clientY - origin.y
                      );
                      if (dist > 28) return;
                    }
                    lastTouchHandledTimeRef.current = Date.now();
                    lastControlsRevealedAt.current = Date.now();
                    togglePlay();
                    showControlsForDuration(5000);
                  }}
                  className="w-10 h-10 rounded-full bg-transparent hover:bg-white/15 active:scale-95 border-none text-white flex items-center justify-center transition outline-none cursor-pointer select-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                  aria-label={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                >
                  {isPlaying ? <Pause className="w-4.5 h-4.5 fill-current" /> : <Play className="w-4.5 h-4.5 fill-current ml-0.5" />}
                </button>

                {/* Volume Transparent Pill (Click to expand inline slider) */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`h-10 rounded-full border-none flex items-center transition px-1 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] ${
                    isVolumeSliderOpen ? 'bg-transparent' : 'bg-transparent hover:bg-white/15'
                  }`}
                >
                  <button
                    type="button"
                    style={{ touchAction: 'manipulation' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsVolumeSliderOpen((prev) => !prev);
                    }}
                    className="w-8 h-8 rounded-full hover:bg-white/10 text-white flex items-center justify-center border-none outline-none cursor-pointer transition"
                    title="Toggle Volume Slider"
                    aria-label="Toggle Volume Slider"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="w-4.5 h-4.5 text-red-400" aria-hidden="true" />
                    ) : (
                      <Volume2 className="w-4.5 h-4.5" aria-hidden="true" />
                    )}
                  </button>

                  {isVolumeSliderOpen && (
                    <div className="flex items-center space-x-1.5 pl-1 pr-2 animate-in fade-in zoom-in-95">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        value={isMuted ? 0 : volume}
                        onChange={handleVolumeChange}
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        aria-label="Volume"
                        style={{
                          background: `linear-gradient(to right, #0b57d0 0%, #2563eb ${isMuted ? 0 : volume}%, rgba(255, 255, 255, 0.28) ${isMuted ? 0 : volume}%, rgba(255, 255, 255, 0.28) 100%)`,
                        }}
                        className="w-16 sm:w-20 h-1 rounded-lg appearance-none cursor-pointer accent-[#2563eb]"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleMute();
                        }}
                        className="text-[10.5px] font-semibold tabular-nums text-white/85 hover:text-white bg-transparent border-none cursor-pointer px-0.5"
                      >
                        {isMuted ? '0%' : `${volume}%`}
                      </button>
                    </div>
                  )}
                </div>

                {/* Timestamp Transparent Display */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="h-10 px-2 rounded-full bg-transparent border-none flex items-center text-xs font-semibold tabular-nums text-white select-none cursor-default whitespace-nowrap drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
                >
                  <span>{formatDuration(currentTime)}</span>
                  <span className="mx-1 text-white/65">/</span>
                  <span className="text-white/90">{formatDuration(duration)}</span>
                </div>
              </div>
            )}

            {/* Right Transparent Controls Cluster: CC, Settings (with HD badge), Live PiP/Chat & Fullscreen */}
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="h-10 px-1 rounded-full bg-transparent border-none flex items-center gap-0.5 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
            >
              {!isLive && (
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCaptions();
                  }}
                  className={`relative w-8 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center font-bold text-xs select-none bg-transparent hover:bg-white/15 ${
                    captionsEnabled ? 'text-white' : 'text-white/95 hover:text-white'
                  }`}
                  title={captionsEnabled ? 'Turn off captions (c)' : 'Turn on captions (c)'}
                  aria-label={captionsEnabled ? 'Turn off captions' : 'Turn on captions'}
                  aria-pressed={captionsEnabled}
                >
                  <span className="tracking-tighter font-mono text-[11px] leading-none">CC</span>
                  {captionsEnabled && (
                    <span className="absolute bottom-1 left-2 right-2 h-[2px] rounded-full bg-red-500" />
                  )}
                </button>
              )}

              {!isLive && (
                <div className="relative" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    style={{ touchAction: 'manipulation' }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOptionsMenuOpen((prev) => !prev);
                      setOptionsView('main');
                    }}
                    className={`relative w-9 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center ${
                      optionsMenuOpen
                        ? 'bg-white/25 text-white'
                        : 'hover:bg-white/15 text-white/95 hover:text-white'
                    }`}
                    title="Settings (Playback speed & Quality)"
                    aria-label="Settings (Playback speed and Quality)"
                    aria-expanded={optionsMenuOpen}
                  >
                    <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
                    {(currentQuality.includes('HD') || currentQuality.startsWith('Auto')) && (
                      <span className="absolute top-0.5 right-0.5 px-1 py-[1px] rounded bg-[#2563eb] text-white text-[7px] font-black leading-none tracking-tight shadow-xs pointer-events-none">
                        HD
                      </span>
                    )}
                  </button>

                  {renderOptionsMenuPopup(
                    isMobilePlayerUi ? 'bottom-[4.5rem] right-0' : 'bottom-[4.5rem] -right-6 sm:-right-8'
                  )}
                </div>
              )}

              {!isNativeAndroid() && isLive && !isMini && !isFullscreen && (
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleWebPip();
                  }}
                  className="w-9 h-8 rounded-full transition border-none outline-none cursor-pointer hover:bg-white/15 text-white/95 hover:text-white flex items-center justify-center"
                  title="Floating Picture-in-Picture (Keep playing across tabs)"
                  aria-label="Floating Picture-in-Picture"
                >
                  <PictureInPicture2 className="w-[18px] h-[18px]" aria-hidden="true" />
                </button>
              )}

              {isFullscreen && onToggleChat && (
                <button
                  type="button"
                  style={{ touchAction: 'manipulation' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleChat();
                  }}
                  className={`w-9 h-8 rounded-full transition border-none outline-none cursor-pointer flex items-center justify-center ${
                    isChatOpen
                      ? 'bg-white/25 text-white'
                      : 'hover:bg-white/15 text-white/95 hover:text-white'
                  }`}
                  title={isChatOpen ? 'Hide Live Chat' : 'Show Live Chat'}
                  aria-label={isChatOpen ? 'Hide Live Chat' : 'Show Live Chat'}
                >
                  <MessageSquare className="w-[18px] h-[18px]" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                style={{ touchAction: 'manipulation' }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFullscreen();
                }}
                className="w-9 h-8 rounded-full hover:bg-white/15 text-white/95 hover:text-white transition border-none outline-none cursor-pointer flex items-center justify-center"
                title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-[18px] h-[18px]" aria-hidden="true" />
                ) : (
                  <Maximize2 className="w-[18px] h-[18px]" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
