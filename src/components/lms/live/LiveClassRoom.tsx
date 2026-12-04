import React, { useEffect, useRef, useState } from 'react';
import { secureStorage } from '../../../lib/secureStorage';
import {
  Radio,
  Send,
  MessageSquare,
  AlertCircle,
  Clock,
  Layers,
  Smile,
  ChevronDown,
  ChevronUp,
  Maximize2,
  PictureInPicture2,
  Play,
  Pause,
  X,
  Trash2,
  Pin,
  PinOff,
  MessageSquareOff,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { useApp } from '../../../lms/LmsContext';
import { auth } from '../../../lib/firebase';
import { getLiveApiBaseUrl, getLiveWsUrl } from '../../../lms/liveApiConfig';
import { getActiveAppInstituteIdOrPrimary } from '../../../lib/masterWorkspace';
import { getGuestDisplayName } from '../../../lib/guestIdentity';
import { useBackHandler, isBrowserFullscreen, exitBrowserFullscreen } from '../../../hooks/useBackNavigation';
import { usePlayerMorphTransition } from '../../../hooks/usePlayerMorphTransition';
import { enterNativePip, isNativeAndroid, setNativePlaybackPlaying, syncNativeStatusBarTheme } from '../../../lib/nativeHardwareBridge';
import { CloakedVideoPlayer } from '../player/CloakedVideoPlayer';
import type { LiveChatMessage, LiveClassSession } from '../../../lms/types';

interface LiveClassRoomProps {
  liveClass: LiveClassSession;
  onBack: () => void;
  isMinimized?: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
  activeTab?: string;
  isInsideBatch?: boolean;
}

const QUICK_EMOJIS = ['🙏', '❤️', '🔥', '👏', '😂', '🎉', '👍', '🙌', '💯', '✨', '🥳', '🚀'];

export const LiveClassRoom: React.FC<LiveClassRoomProps> = ({
  liveClass,
  onBack,
  isMinimized = false,
  onMinimize,
  onExpand,
  activeTab = 'home',
  isInsideBatch = false,
}) => {
  const { user, batches, stopLiveClass, showSecurityToast, isGuestAllowedForBatch } = useApp();

  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [isStreamEnded, setIsStreamEnded] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [pinnedMessage, setPinnedMessage] = useState<LiveChatMessage | null>(null);
  const [isChatMuted, setIsChatMuted] = useState(false);
  const [isSignedInFirebase, setIsSignedInFirebase] = useState<boolean>(() =>
    Boolean(auth.currentUser && !auth.currentUser.isAnonymous)
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setIsSignedInFirebase(Boolean(fbUser && !fbUser.isAnonymous));
    });
    return () => unsub();
  }, []);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showEndConfirmModal, setShowEndConfirmModal] = useState(false);
  const [isEndingClass, setIsEndingClass] = useState(false);
  const [isMobileChatCollapsed, setIsMobileChatCollapsed] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isInNativePip, setIsInNativePip] = useState(false);
  const [isMiniControlsActive, setIsMiniControlsActive] = useState(false);
  const wasInNativePipRef = useRef(false);
  const miniControlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Desktop Theatre Fullscreen + Toggleable Side Chat
  const theatreRef = useRef<HTMLDivElement | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );
  const [isTheatreFullscreen, setIsTheatreFullscreen] = useState(false);
  const [isFullscreenChatOpen, setIsFullscreenChatOpen] = useState(true);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const initialWindowHeightRef = useRef<number>(typeof window !== 'undefined' ? window.innerHeight : 0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (initialWindowHeightRef.current === 0) {
      initialWindowHeightRef.current = window.innerHeight;
    }
    const updateViewportHeight = () => {
      const isTouchOrAndroid = isNativeAndroid() || ('ontouchstart' in window);
      const vv = window.visualViewport;
      const baseHeight = initialWindowHeightRef.current || window.innerHeight;
      if (vv) {
        const keyboardActive =
          vv.height < window.innerHeight - 80 ||
          (baseHeight > 0 && window.innerHeight < baseHeight - 100);
        setIsKeyboardOpen(keyboardActive);
        // Apply on mobile portrait OR any touch/Android device when keyboard is active (including landscape tablets)
        if (window.innerWidth < 1024 || (isTouchOrAndroid && keyboardActive)) {
          setViewportHeight(vv.height);
        } else {
          setViewportHeight(null);
        }
      } else {
        const keyboardActive = baseHeight > 0 && window.innerHeight < baseHeight - 100;
        setViewportHeight(null);
        setIsKeyboardOpen(keyboardActive);
      }
    };
    updateViewportHeight();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateViewportHeight);
    }
    window.addEventListener('resize', updateViewportHeight);
    return () => {
      window.visualViewport?.removeEventListener('resize', updateViewportHeight);
      window.removeEventListener('resize', updateViewportHeight);
    };
  }, []);

  // Sync status bar theme for native Android
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const isDark = document.documentElement.classList.contains('dark');
    syncNativeStatusBarTheme(isDark);
  }, [isDesktop]);

  const wsRef = useRef<WebSocket | null>(null);
  const chatScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);

  const resetScrollToTop = () => {
    const isTouchOrMobile =
      isNativeAndroid() ||
      ('ontouchstart' in window) ||
      (typeof window !== 'undefined' && window.innerWidth < 1024);
    if (!isTouchOrMobile && !isNativeAndroid()) return;

    const doReset = () => {
      if (theatreRef.current && theatreRef.current.scrollTop !== 0) {
        theatreRef.current.scrollTop = 0;
      }
      if (typeof window !== 'undefined' && (window.scrollY !== 0 || window.scrollX !== 0)) {
        window.scrollTo(0, 0);
      }
      if (typeof document !== 'undefined') {
        if (document.documentElement && document.documentElement.scrollTop !== 0) {
          document.documentElement.scrollTop = 0;
        }
        if (document.body && document.body.scrollTop !== 0) {
          document.body.scrollTop = 0;
        }
      }
    };

    doReset();
    requestAnimationFrame(doReset);
    setTimeout(doReset, 60);
    setTimeout(doReset, 180);
    setTimeout(doReset, 350);
  };

  const dismissSoftKeyboardIfNeeded = () => {
    const isTouchOrMobile = isNativeAndroid() || ('ontouchstart' in window) || (typeof window !== 'undefined' && window.innerWidth < 1024);
    if (isTouchOrMobile) {
      chatInputRef.current?.blur();
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      resetScrollToTop();
    }
  };

  useBackHandler({
    id: `live_class_room_${liveClass.id}`,
    isOpen: !isMinimized && !isInNativePip,
    priority: 50,
    onBack: () => {
      if (isBrowserFullscreen()) {
        exitBrowserFullscreen();
        return;
      }
      if (onMinimize) {
        onMinimize();
      } else {
        onBack();
      }
    },
  });

  // Keep native Android PiP & MediaPlaybackService bridge informed of active live playback
  useEffect(() => {
    setNativePlaybackPlaying(Boolean(isPlaying && !isStreamEnded), {
      title: liveClass.title,
      isLive: true,
    });
    return () => {
      setNativePlaybackPlaying(false);
    };
  }, [isPlaying, isStreamEnded, liveClass.title]);

  // Listen for Android OS PiP mode changes (outside-app floating PiP window)
  useEffect(() => {
    const handleNativePip = (e: any) => {
      const inPip = Boolean(e?.detail?.inPip);
      setIsInNativePip(inPip);
      if (wasInNativePipRef.current && !inPip) {
        onExpand?.();
      }
      wasInNativePipRef.current = inPip;
    };
    window.addEventListener('nativePipChanged', handleNativePip);
    return () => window.removeEventListener('nativePipChanged', handleNativePip);
  }, [onExpand]);

  const showMiniControlsForDuration = (duration = 5000) => {
    setIsMiniControlsActive(true);
    if (miniControlsTimeoutRef.current) clearTimeout(miniControlsTimeoutRef.current);
    miniControlsTimeoutRef.current = setTimeout(() => {
      setIsMiniControlsActive(false);
      miniControlsTimeoutRef.current = null;
    }, duration);
  };

  const isTestMode = activeTab === 'take-test' || activeTab === 'omr-test';
  const isBottomNavVisible = !isInsideBatch && ['home', 'batches', 'tests', 'analytics'].includes(activeTab);

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 1024);
    const onFsChange = () => {
      const fsEl = document.fullscreenElement || (document as any).webkitFullscreenElement;
      if (!fsEl) setIsTheatreFullscreen(false);
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  // Auto-reset scroll when soft keyboard collapses on mobile & tablet
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    let prevHeight = vv.height;

    const handleViewportResize = () => {
      // When viewport expands by more than 80px, software keyboard was dismissed
      if (vv.height > prevHeight + 80) {
        resetScrollToTop();
      }
      prevHeight = vv.height;
    };

    vv.addEventListener('resize', handleViewportResize);
    return () => {
      vv.removeEventListener('resize', handleViewportResize);
    };
  }, []);

  useEffect(() => {
    const el = chatScrollContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    let isMounted = true;
    const instituteId = getActiveAppInstituteIdOrPrimary();
    let ws: WebSocket | null = null;
    let fallbackPoll: ReturnType<typeof setInterval> | null = null;

    const getToken = async () =>
      auth.currentUser && !auth.currentUser.isAnonymous
        ? auth.currentUser.getIdToken().catch(() => null)
        : null;

    const fetchLatestMessages = async () => {
      const idToken = await getToken();
      if (!idToken || !isMounted) return;
      fetch(`${getLiveApiBaseUrl()}/api/live/${liveClass.id}/chat?instituteId=${encodeURIComponent(instituteId)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!isMounted || !data) return;
          if (Array.isArray(data.messages)) {
            setMessages((prev) => {
              const serverIds = new Set(data.messages.map((m: LiveChatMessage) => m.id));
              const pendingOptimistic = prev.filter((m) => m.id.startsWith('temp_') && !serverIds.has(m.id));
              return [...data.messages, ...pendingOptimistic];
            });
          }
          if (data.pinnedMessage !== undefined) setPinnedMessage(data.pinnedMessage);
          if (typeof data.isChatMuted === 'boolean') setIsChatMuted(data.isChatMuted);
        })
        .catch(() => {});
    };

    const initConnection = async () => {
      const idToken = await getToken();
      if (!isMounted || !idToken) return;

      ws = new WebSocket(getLiveWsUrl({ instituteId, liveClassId: liveClass.id, token: idToken }));
      wsRef.current = ws;

      ws.onopen = () => {
        ws?.send(
          JSON.stringify({
            type: 'subscribe',
            liveClassId: liveClass.id,
          })
        );
      };

      ws.onmessage = (event) => {
        if (!isMounted) return;
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'chat_history' && Array.isArray(data.messages)) {
            setMessages(data.messages);
            if (data.pinnedMessage !== undefined) setPinnedMessage(data.pinnedMessage);
            if (typeof data.isChatMuted === 'boolean') setIsChatMuted(data.isChatMuted);
          } else if (data.type === 'chat_message' && data.message) {
            setMessages((prev) => {
              const incoming = data.message as LiveChatMessage & { clientMsgId?: string };
              const filtered = incoming.clientMsgId
                ? prev.filter((m) => m.id !== incoming.clientMsgId)
                : prev;
              if (filtered.some((m) => m.id === incoming.id)) return filtered;
              return [...filtered, incoming];
            });
          } else if (data.type === 'chat_message_deleted' && data.messageId) {
            setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
            setPinnedMessage((prev) => (prev?.id === data.messageId ? null : prev));
          } else if (data.type === 'chat_pinned') {
            setPinnedMessage(data.message || null);
            if (data.message?.message) {
              showSecurityToast(`📌 Pinned: ${String(data.message.message).slice(0, 60)}`);
            }
          } else if (data.type === 'chat_unpinned') {
            setPinnedMessage(null);
            showSecurityToast('Pinned message removed.');
          } else if (data.type === 'chat_mute_state' && typeof data.muted === 'boolean') {
            setIsChatMuted(data.muted);
            showSecurityToast(
              data.muted
                ? '🔇 Live chat muted by instructor.'
                : '🔊 Live chat unmuted. You can now send messages.'
            );
          } else if (data.type === 'live_class_ended' && data.liveClassId === liveClass.id) {
            setIsStreamEnded(true);
          }
        } catch {}
      };

      void fetchLatestMessages();
      fallbackPoll = setInterval(() => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          void fetchLatestMessages();
        }
      }, 3000);
    };

    void initConnection();

    return () => {
      isMounted = false;
      if (fallbackPoll) clearInterval(fallbackPoll);
      if (ws && ws.readyState <= 1) ws.close();
    };
  }, [liveClass.id, user.id, isSignedInFirebase]);

  const isGuestSender =
    !isSignedInFirebase ||
    (user.role !== 'admin' &&
      (!user.id ||
        user.id === 'usr_guest_001' ||
        user.id === 'guest' ||
        user.id === 'guest-user' ||
        user.id.startsWith('guest_') ||
        user.email === 'guest@elevatelabs.in' ||
        user.name === 'Guest Student'));

  const resolvedSenderName = isGuestSender
    ? getGuestDisplayName() || (user.name && user.name !== 'Guest Student' ? user.name : 'Guest Student')
    : user.name || 'Student';

  const currentSenderId = React.useMemo(() => {
    if (!isGuestSender && user.id && user.id !== 'guest-user' && user.id !== 'anonymous') {
      return user.id;
    }
    try {
      const key = 'elevate_live_guest_id_v1';
      let gid = secureStorage.getItem(key);
      if (!gid) {
        gid = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        secureStorage.setItem(key, gid);
      }
      return gid;
    } catch {
      return user.id || 'guest-user';
    }
  }, [isGuestSender, user.id]);

  const handleDeleteMessage = async (messageId: string) => {
    if (!messageId || isStreamEnded) return;
    // 1-tap instant removal
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
    setPinnedMessage((prev) => (prev?.id === messageId ? null : prev));
    if (messageId.startsWith('temp_')) return;

    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'delete_chat_message',
            liveClassId: liveClass.id,
            messageId,
            senderId: currentSenderId,
            senderRole: user.role,
          })
        );
      } else {
        const idToken =
          auth.currentUser && !auth.currentUser.isAnonymous
            ? await auth.currentUser.getIdToken().catch(() => null)
            : null;
        if (!idToken) return;
        await fetch(`${getLiveApiBaseUrl()}/api/live/${liveClass.id}/chat/${encodeURIComponent(messageId)}`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            instituteId: getActiveAppInstituteIdOrPrimary(),
            senderId: currentSenderId,
            senderRole: user.role,
          }),
        });
      }
    } catch {}
  };

  const handleTogglePinMessage = (msg: LiveChatMessage) => {
    if (user.role !== 'admin' || isStreamEnded) return;
    const isAlreadyPinned = pinnedMessage?.id === msg.id;
    const nextPinned = isAlreadyPinned ? null : msg;
    setPinnedMessage(nextPinned);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify(
          isAlreadyPinned
            ? { type: 'unpin_message', liveClassId: liveClass.id }
            : { type: 'pin_message', liveClassId: liveClass.id, message: msg }
        )
      );
    }
  };

  const handleToggleMuteChat = () => {
    if (user.role !== 'admin' || isStreamEnded) return;
    const nextMuted = !isChatMuted;
    setIsChatMuted(nextMuted);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'set_chat_muted',
          liveClassId: liveClass.id,
          muted: nextMuted,
        })
      );
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) {
      dismissSoftKeyboardIfNeeded();
      return;
    }
    if (isStreamEnded || isSending) return;
    if (isChatMuted && user.role !== 'admin') return;

    dismissSoftKeyboardIfNeeded();
    setIsSending(true);
    setChatInput('');
    setShowEmojiPicker(false);

    const optimisticId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const optimisticMsg: LiveChatMessage = {
      id: optimisticId,
      liveClassId: liveClass.id,
      senderId: currentSenderId,
      senderName: resolvedSenderName,
      senderRole: user.role === 'admin' ? 'admin' : 'student',
      isGuest: isGuestSender,
      message: text,
      timestamp: new Date().toISOString(),
      source: 'app',
    };

    // Show message immediately in the chat list without waiting for network/reload
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      // Primary: send directly over WebSocket (Cloudflare 20:1 incoming billing + $0 outgoing broadcast)
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'chat_message',
            clientMsgId: optimisticId,
            liveClassId: liveClass.id,
            senderId: currentSenderId,
            senderName: resolvedSenderName,
            senderRole: user.role,
            isGuest: isGuestSender,
            message: text,
          })
        );
      } else {
        const idToken =
          auth.currentUser && !auth.currentUser.isAnonymous
            ? await auth.currentUser.getIdToken().catch(() => null)
            : null;
        if (!idToken) {
          setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
          return;
        }
        const res = await fetch(`${getLiveApiBaseUrl()}/api/live/${liveClass.id}/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            instituteId: getActiveAppInstituteIdOrPrimary(),
            clientMsgId: optimisticId,
            senderId: currentSenderId,
            senderName: resolvedSenderName,
            senderRole: user.role,
            isGuest: isGuestSender,
            message: text,
          }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const saved: LiveChatMessage | undefined = data?.message;
          if (saved) {
            setMessages((prev) => {
              const withoutOptimistic = prev.filter((m) => m.id !== optimisticId);
              if (withoutOptimistic.some((m) => m.id === saved.id)) return withoutOptimistic;
              return [...withoutOptimistic, saved];
            });
          }
        }
      }
    } finally {
      setIsSending(false);
    }
  };

  const targetBatchTitles = batches
    .filter((b) => liveClass.batchIds.includes(b.id))
    .map((b) => b.title)
    .join(', ');

  const primaryBatchId = liveClass.batchIds[0] || 'batch_testing_01';
  const isGuestAllowedForLive = liveClass.batchIds.some((bid) => isGuestAllowedForBatch(bid));
  const startedTimeText = new Date(liveClass.startedAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const morph = usePlayerMorphTransition({
    isMinimized,
    isDisabled: isInNativePip || isTheatreFullscreen || isStreamEnded,
    externalHostRef: theatreRef,
    onMinimize: () => onMinimize?.(),
    onExpand: () => onExpand?.(),
    onDismiss: onBack,
  });

  if (isStreamEnded) {
    return (
      <div className="max-w-3xl mx-auto px-4 pt-10 pb-20">
        <div className="bg-white dark:bg-[#1e2028] rounded-3xl p-8 sm:p-10 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center mx-auto">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Live Class Has Ended
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            This live session has ended and its temporary live chat has been cleared.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="px-6 py-2.5 rounded-full bg-[#0b57d0] text-white text-xs font-bold border-none outline-none cursor-pointer"
          >
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Mobile & Tablet Status Bar Background Guard (Matches Video Player top safe-area) */}
      {!isMinimized && !isInNativePip && !isTheatreFullscreen && (
        <div
          className={`fixed top-0 inset-x-0 h-[var(--android-status-bar-height,env(safe-area-inset-top,0px))] bg-white dark:bg-[#0b0c10] lg:bg-[#e5e9f0] lg:dark:bg-[#0b0c10] z-50 pointer-events-none transition-colors ${
            isNativeAndroid() ? 'block' : 'lg:hidden'
          }`}
        />
      )}
      <div
        ref={theatreRef}
        {...(isMinimized && !isInNativePip ? morph.dragHandlers : {})}
        onClick={
          isMinimized && !isInNativePip
            ? () => {
                if (morph.shouldSuppressClick()) return;
                morph.triggerExpand(() => onExpand?.());
              }
            : undefined
        }
        style={
          viewportHeight && !isMinimized && !isInNativePip && !isTheatreFullscreen
            ? { height: `${viewportHeight}px`, bottom: 'auto' }
            : undefined
        }
        className={
          isInNativePip
            ? 'is-native-pip fixed inset-0 w-full h-full z-[99999] bg-black overflow-hidden flex items-center justify-center p-0 m-0'
            : isTheatreFullscreen
            ? 'fixed inset-0 z-[9999] w-screen h-screen bg-black flex flex-row overflow-hidden'
            : isMinimized
            ? `is-minimized fixed right-3 sm:right-5 md:right-6 ${
                isBottomNavVisible
                  ? 'bottom-[calc(72px+env(safe-area-inset-bottom,0px))] md:bottom-5'
                  : 'bottom-[calc(16px+env(safe-area-inset-bottom,0px))] md:bottom-5'
              } w-[280px] xs:w-[300px] sm:w-[340px] md:w-[380px] z-50 bg-white dark:bg-[#16181d] text-slate-900 dark:text-white rounded-2xl md:rounded-3xl shadow-2xl ring-1 ring-slate-200/90 dark:ring-white/10 border-0 border-none p-0 select-none overflow-hidden touch-none cursor-pointer ${
                !isTestMode ? 'flex flex-col' : 'hidden'
              }`
            : `fixed inset-x-0 ${
                viewportHeight ? 'top-0' : 'bottom-0'
              } ${
                isNativeAndroid()
                  ? 'top-0 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.65rem)]'
                  : 'top-[var(--android-status-bar-height,env(safe-area-inset-top,0px))] lg:top-[62px] lg:h-[calc(100vh-62px)] lg:pt-2.5'
              } z-[48] flex flex-col w-full lg:max-w-[1760px] lg:mx-auto px-0 lg:px-8 pb-0 lg:pb-24 ${
                isKeyboardOpen ? 'overflow-hidden' : 'overflow-hidden lg:overflow-y-auto lg:overscroll-contain'
              } bg-white dark:bg-[#0b0c10] lg:bg-[#e5e9f0] lg:dark:bg-[#0b0c10]`
        }
      >
      {/* Main Split Container (Desktop: Video scales diagonally to max viewport fit; Live Chat optimizes remaining width) */}
      <div
        className={
          isInNativePip
            ? 'w-full h-full flex items-center justify-center bg-black'
            : isMinimized
            ? 'w-full flex flex-col'
            : isTheatreFullscreen
            ? 'flex-1 flex flex-row min-h-0 min-w-0 w-full h-full'
            : 'flex-1 min-h-0 lg:flex-none lg:min-h-fit flex flex-col lg:flex-row lg:items-start lg:gap-5'
        }
      >
        {/* LEFT / TOP: Cloaked Video Player + Title Card (Never unmounts across Expanded / MiniPlayer / PiP) */}
        <div
          className={
            isInNativePip
              ? 'w-full h-full flex items-center justify-center bg-black'
              : isMinimized
              ? 'w-full flex flex-col'
              : isTheatreFullscreen
              ? 'flex-1 min-w-0 h-full flex flex-col bg-black relative'
              : 'shrink-0 lg:w-full lg:shrink lg:min-w-0 lg:max-w-[calc((100vh-11rem)*16/9)] flex flex-col lg:space-y-3'
          }
        >
          {/* Video Player Frame (Never unmounts — GPU FLIP & swipe morph target) */}
          <div
            ref={morph.videoStageRef}
            {...(!isMinimized && !isInNativePip && !isTheatreFullscreen ? morph.dragHandlers : {})}
            style={!isMinimized && !isInNativePip && !isTheatreFullscreen ? { touchAction: 'pan-x' } : undefined}
            className={
              isInNativePip
                ? 'w-full h-full bg-black flex items-center justify-center p-0 m-0 overflow-hidden'
                : isMinimized
                ? 'w-full aspect-video shrink-0 rounded-t-2xl md:rounded-t-3xl overflow-hidden relative bg-black group/minivid'
                : isTheatreFullscreen
                ? 'flex-1 min-h-0 w-full h-full flex items-center justify-center bg-black'
                : 'w-full aspect-video bg-black rounded-none lg:rounded-3xl overflow-hidden shrink-0 relative'
            }
          >
            {isMinimized && !isInNativePip && (
              <div
                className={`absolute inset-0 z-30 transition-opacity duration-200 pointer-events-auto select-none ${
                  isMiniControlsActive
                    ? 'opacity-100'
                    : 'opacity-0 group-hover/minivid:opacity-100'
                }`}
                onMouseEnter={() => showMiniControlsForDuration(5000)}
                onTouchStart={() => showMiniControlsForDuration(5000)}
                onClick={(e) => {
                  e.stopPropagation();
                  showMiniControlsForDuration(5000);
                }}
              >
                <div
                  className="absolute top-0 inset-x-0 h-14 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-start justify-between px-2.5 pt-2 z-10"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      morph.triggerExpand(() => onExpand?.());
                    }}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/60 hover:bg-black/80 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md"
                    title="Expand Live Class"
                    aria-label="Expand Live Class"
                  >
                    <Maximize2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </button>
                  <div className="flex items-center gap-1.5">
                    {isNativeAndroid() && (
                      <button
                        type="button"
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
                      onClick={(e) => {
                        e.stopPropagation();
                        onBack();
                      }}
                      className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-black/60 hover:bg-rose-600 active:scale-90 text-white flex items-center justify-center transition border-none outline-none cursor-pointer shadow-md"
                      title="Leave Live Class"
                      aria-label="Leave Live Class"
                    >
                      <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            <CloakedVideoPlayer
              encryptedVideoId={liveClass.encryptedVideoId}
              title={liveClass.title}
              user={user}
              batchId={primaryBatchId}
              lectureId={liveClass.id}
              isGuestAllowed={isGuestAllowedForLive}
              isLive={true}
              isMini={isMinimized && !isInNativePip}
              autoPlay={true}
              isPlayingProp={isPlaying}
              onPlayStateChange={setIsPlaying}
              onMinimize={onMinimize ? () => morph.triggerMinimize(() => onMinimize()) : undefined}
              externalFullscreenContainerRef={isDesktop ? theatreRef : undefined}
              onFullscreenChange={(fs) => {
                if (isDesktop) setIsTheatreFullscreen(fs);
              }}
              isChatOpen={isFullscreenChatOpen}
              onToggleChat={isDesktop ? () => setIsFullscreenChatOpen((prev) => !prev) : undefined}
            />
          </div>

          {/* Minimized Bottom Strip */}
          {isMinimized && !isInNativePip && (
            <div
              ref={morph.miniStripRef}
              className="px-3 py-2 flex items-center justify-between gap-2 bg-white dark:bg-[#16181d] text-slate-900 dark:text-white border-t border-slate-100 dark:border-white/5 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-extrabold uppercase shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                  LIVE
                </span>
                <span className="text-xs font-bold truncate text-slate-900 dark:text-white">
                  {liveClass.title}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    morph.triggerExpand(() => onExpand?.());
                  }}
                  className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-700 dark:text-white border-none outline-none cursor-pointer bg-transparent transition"
                  aria-label="Expand Live Class"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Compact Metadata & Status Card (Live Stream Active + End Class live here on Desktop) */}
          {!isTheatreFullscreen && !isMinimized && !isInNativePip && (
            <div
              ref={morph.secondarySheetRef}
              className="px-4 py-2.5 lg:px-4 lg:py-3 bg-white dark:bg-[#0b0c10] lg:dark:bg-[#1e2028] rounded-none lg:rounded-2xl border-b border-slate-100 dark:border-white/5 lg:border-none shrink-0"
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center space-x-2.5 min-w-0">
                  <h1 className="text-lg sm:text-xl lg:text-base font-extrabold text-slate-900 dark:text-white truncate">
                    {liveClass.title}
                  </h1>
                  <span className="hidden lg:inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 text-[11px] font-bold shrink-0">
                    <Radio className="w-3 h-3 animate-pulse" />
                    <span>Live Stream Active</span>
                  </span>
                </div>

                {user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => setShowEndConfirmModal(true)}
                    className="px-3 py-1.5 lg:px-3.5 lg:py-1.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold border-none outline-none cursor-pointer shrink-0 transition"
                  >
                    End Class
                  </button>
                )}
              </div>

              <div className="mt-1.5 lg:mt-1 flex items-center flex-wrap gap-x-3 gap-y-1 text-[13px] lg:text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                <span className="inline-flex items-center space-x-1.5 lg:space-x-1 truncate">
                  <Layers className="w-3.5 h-3.5 lg:w-3 lg:h-3 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span className="truncate">{targetBatchTitles || 'Enrolled Batch'}</span>
                </span>
                <span className="inline-flex items-center space-x-1.5 lg:space-x-1 font-mono text-xs lg:text-[10px] shrink-0">
                  <Clock className="w-3.5 h-3.5 lg:w-3 lg:h-3 shrink-0" />
                  <span>Started {startedTimeText}</span>
                </span>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT / BOTTOM: White Card on Desktop (Fixed height, adapts remaining width), Plain White on Mobile */}
        {!isMinimized && !isInNativePip && (!isTheatreFullscreen || isFullscreenChatOpen) && (
          <div
            ref={morph.sheetRef}
            style={
              isKeyboardOpen && viewportHeight && isDesktop
                ? {
                    height: `calc(${viewportHeight}px - var(--android-status-bar-height, 0px) - 1.5rem)`,
                    maxHeight: `calc(${viewportHeight}px - var(--android-status-bar-height, 0px) - 1.5rem)`,
                  }
                : undefined
            }
            className={
              isTheatreFullscreen
                ? 'w-[300px] xl:w-[320px] h-full flex flex-col bg-white/95 dark:bg-[#12141a] text-slate-900 dark:text-white shrink-0'
                : `${isMobileChatCollapsed ? 'shrink-0 lg:flex-1' : 'flex-1 min-h-0'} lg:flex-1 lg:min-w-[340px] xl:min-w-[380px] lg:sticky lg:top-0 flex flex-col ${
                    isKeyboardOpen ? 'h-full' : 'lg:h-[calc(100vh-5.25rem)]'
                  } bg-white dark:bg-[#0b0c10] lg:bg-white lg:dark:bg-[#1e2028] rounded-none lg:rounded-3xl shadow-none lg:shadow-sm overflow-hidden`
            }
          >
            {/* Chat Header (Borderless) */}
            <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0 bg-transparent">
              <div className="flex items-center space-x-2 min-w-0">
                <MessageSquare className="w-[18px] h-[18px] lg:w-4 lg:h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                <h3 className="text-[15px] sm:text-base lg:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                  Live Chat
                </h3>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={handleToggleMuteChat}
                    title={isChatMuted ? 'Unmute chat for students' : 'Mute chat for students'}
                    aria-label={isChatMuted ? 'Unmute chat for students' : 'Mute chat for students'}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border-none outline-none cursor-pointer transition ${
                      isChatMuted
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/15'
                    }`}
                  >
                    <MessageSquareOff className="w-3.5 h-3.5" />
                    <span>{isChatMuted ? 'Unmute Chat' : 'Mute Chat'}</span>
                  </button>
                )}
                {!isTheatreFullscreen && (
                  <button
                    type="button"
                    onClick={() => setIsMobileChatCollapsed((prev) => !prev)}
                    className="lg:hidden p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 border-none outline-none cursor-pointer bg-transparent transition"
                    aria-label={isMobileChatCollapsed ? 'Expand Live Chat' : 'Collapse Live Chat'}
                    title={isMobileChatCollapsed ? 'Expand Live Chat' : 'Collapse Live Chat'}
                  >
                    <ChevronDown
                      className={`w-4.5 h-4.5 transition-transform duration-200 ${
                        isMobileChatCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                  </button>
                )}
              </div>
            </div>

            {/* Pinned Message Banner */}
            {pinnedMessage && (!isMobileChatCollapsed || isTheatreFullscreen) && (
              <div className="mx-2.5 mb-1.5 px-3 py-2 rounded-2xl bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/10 border border-[#0b57d0]/20 dark:border-[#a8c7fa]/20 flex items-start justify-between gap-2 shrink-0">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <Pin className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0b57d0] dark:text-[#a8c7fa]">
                        Pinned
                      </span>
                      <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 truncate">
                        {pinnedMessage.senderName}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 dark:text-slate-100 break-words leading-snug mt-0.5">
                      {pinnedMessage.message}
                    </p>
                  </div>
                </div>
                {user.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => handleTogglePinMessage(pinnedMessage)}
                    title="Unpin message"
                    aria-label="Unpin message"
                    className="p-1 rounded-full text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 border-none outline-none cursor-pointer bg-transparent shrink-0 transition"
                  >
                    <PinOff className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Transparent Compact Messages Feed (Independent scroll only inside chat list) */}
            <div
              ref={chatScrollContainerRef}
              className={`${
                isMobileChatCollapsed && !isTheatreFullscreen ? 'hidden lg:block' : ''
              } flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 py-1 space-y-1 lg:space-y-0.5`}
            >
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-sm lg:text-xs text-slate-400 space-y-1.5">
                  <MessageSquare className="w-7 h-7 lg:w-6 lg:h-6 opacity-30" />
                  <p>No messages yet. Say hello!</p>
                </div>
              ) : (
                messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'admin';
                  const canDelete =
                    !msg.id.startsWith('sys_') &&
                    (user.role === 'admin' || (Boolean(msg.senderId) && msg.senderId === currentSenderId));
                  return (
                    <div
                      key={msg.id}
                      className="px-2.5 py-1.5 lg:px-2 lg:py-1 rounded-xl transition hover:bg-black/5 dark:hover:bg-white/5 text-slate-900 dark:text-slate-100"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center space-x-1.5 min-w-0">
                            <span
                              className={`font-bold truncate text-[13.5px] lg:text-[11.5px] ${
                                isAdmin
                                  ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {msg.senderName}
                            </span>
                            {isAdmin && (
                              <span className="px-1.5 py-0.5 lg:py-0.2 rounded-full bg-[#0b57d0] text-white text-[10px] lg:text-[9px] font-extrabold uppercase shrink-0">
                                Admin
                              </span>
                            )}
                            {!isAdmin && msg.isGuest && (
                              <span
                                title="Guest Mode"
                                className="inline-flex items-center justify-center w-4.5 h-4.5 lg:w-4 lg:h-4 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] lg:text-[9px] font-black shrink-0"
                              >
                                G
                              </span>
                            )}
                          </div>
                          <p className="text-[14px] lg:text-[12px] leading-snug break-words mt-0.5 lg:mt-0">
                            {msg.message}
                          </p>
                        </div>

                        <div className="flex flex-col items-end shrink-0 gap-0.5">
                          <span className="text-[11px] lg:text-[9.5px] text-slate-400 font-mono">
                            {new Date(msg.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <div className="flex items-center gap-0.5">
                            {user.role === 'admin' && (
                              <button
                                type="button"
                                onClick={() => handleTogglePinMessage(msg)}
                                title={pinnedMessage?.id === msg.id ? 'Unpin message' : 'Pin message'}
                                aria-label={pinnedMessage?.id === msg.id ? 'Unpin message' : 'Pin message'}
                                className={`p-1 rounded-full border-none outline-none cursor-pointer bg-transparent transition active:scale-90 ${
                                  pinnedMessage?.id === msg.id
                                    ? 'text-[#0b57d0] dark:text-[#a8c7fa] bg-[#0b57d0]/10'
                                    : 'text-slate-400 hover:text-[#0b57d0] hover:bg-[#0b57d0]/10'
                                }`}
                              >
                                {pinnedMessage?.id === msg.id ? (
                                  <PinOff className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                                ) : (
                                  <Pin className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                                )}
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteMessage(msg.id)}
                                title="Delete message"
                                aria-label="Delete message"
                                className="p-1 rounded-full text-slate-400 hover:text-red-500 hover:bg-red-500/10 border-none outline-none cursor-pointer bg-transparent transition active:scale-90"
                              >
                                <Trash2 className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Pinned Bottom Borderless Chat Input Bar with Emoji Picker */}
            <form
              onSubmit={handleSendMessage}
              className={`${
                isMobileChatCollapsed && !isTheatreFullscreen ? 'hidden lg:block' : ''
              } relative px-3.5 shrink-0 bg-white dark:bg-[#0b0c10] lg:bg-transparent transition-all ${
                isKeyboardOpen || isInputFocused
                  ? 'pt-2 pb-4 sm:pb-5'
                  : 'pt-2 pb-[max(1rem,env(safe-area-inset-bottom,1rem))]'
              }`}
            >
              {showEmojiPicker && (
                <div className="absolute bottom-16 left-2.5 right-2.5 p-2 rounded-2xl bg-white dark:bg-[#1e2028] shadow-lg flex flex-wrap gap-1.5 z-20">
                  {QUICK_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setChatInput((prev) => `${prev}${emoji}`)}
                      className="w-9 h-9 lg:w-8 lg:h-8 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-lg lg:text-base border-none outline-none cursor-pointer bg-transparent transition active:scale-90"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}

              {isGuestSender ? (
                <div className="flex items-center justify-center gap-2 bg-slate-100 dark:bg-[#282a32] text-slate-600 dark:text-slate-300 rounded-full px-3.5 py-2.5 text-xs font-semibold">
                  <MessageSquareOff className="w-4 h-4 shrink-0" />
                  <span>Sign in to join Live Chat.</span>
                </div>
              ) : isChatMuted && user.role !== 'admin' ? (
                <div className="flex items-center justify-center gap-2 bg-amber-500/10 text-amber-800 dark:text-amber-200 rounded-full px-3.5 py-2.5 text-xs font-semibold">
                  <MessageSquareOff className="w-4 h-4 shrink-0" />
                  <span>Chat is muted by the instructor.</span>
                </div>
              ) : (
                <div className="flex items-center space-x-1.5 bg-[#e3e8f0] dark:bg-[#282a32] rounded-full px-3 py-1.5 lg:px-2.5 transition">
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker((prev) => !prev)}
                    className="p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 border-none outline-none cursor-pointer bg-transparent transition shrink-0"
                    title="Add Emoji"
                  >
                    <Smile className="w-[18px] h-[18px] lg:w-4 lg:h-4" />
                  </button>
                  <input
                    ref={chatInputRef}
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onFocus={() => {
                      setIsInputFocused(true);
                      requestAnimationFrame(() => {
                        if (typeof window !== 'undefined') window.scrollTo(0, 0);
                        if (theatreRef.current) theatreRef.current.scrollTop = 0;
                      });
                      setTimeout(() => {
                        if (typeof window !== 'undefined') window.scrollTo(0, 0);
                        if (theatreRef.current) theatreRef.current.scrollTop = 0;
                      }, 100);
                    }}
                    onBlur={() => {
                      setIsInputFocused(false);
                      resetScrollToTop();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        if (!chatInput.trim()) {
                          e.preventDefault();
                          dismissSoftKeyboardIfNeeded();
                        }
                      }
                    }}
                    enterKeyHint="send"
                    placeholder={`Chat as ${resolvedSenderName}...`}
                    maxLength={500}
                    className="flex-1 px-1.5 py-1 bg-transparent text-sm lg:text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 border-none outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!chatInput.trim() || isSending}
                    onTouchEnd={() => {
                      if (chatInput.trim()) {
                        dismissSoftKeyboardIfNeeded();
                      }
                    }}
                    className="p-2 rounded-full bg-[#0b57d0] text-white disabled:opacity-65 border-none outline-none cursor-pointer transition hover:scale-105 active:scale-95 shrink-0"
                    title="Send Reply"
                  >
                    <Send className="w-4 h-4 lg:w-3.5 lg:h-3.5" />
                  </button>
                </div>
              )}
            </form>
          </div>
        )}
      </div>

      {/* End Class Confirmation Pop-up Modal */}
      {showEndConfirmModal && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#1e2028] rounded-3xl max-w-sm w-full p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  End Live Class?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  This will stop the stream for all students and clear temporary chat history.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end space-x-2 pt-1">
              <button
                type="button"
                disabled={isEndingClass}
                onClick={() => setShowEndConfirmModal(false)}
                className="px-4 py-2 rounded-full bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 text-xs font-bold border-none outline-none cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isEndingClass}
                onClick={async () => {
                  setIsEndingClass(true);
                  await stopLiveClass(liveClass.id);
                  setIsEndingClass(false);
                  setShowEndConfirmModal(false);
                  showSecurityToast('Live class ended and ephemeral chat cleared.');
                  onBack();
                }}
                className="px-4 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold border-none outline-none cursor-pointer disabled:opacity-50"
              >
                {isEndingClass ? 'Ending...' : 'Yes, End Class'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
};
