import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Check,
  Radio,
  Search,
  ListVideo,
  KeyRound,
  AlertCircle,
  Youtube,
  Lock,
  EyeOff,
  Globe,
  Folder,
  Play,
  Link2,
  X,
  Sparkles,
} from 'lucide-react';
import {
  getCachedYouTubeReadonlyToken,
  clearYouTubeReadonlyToken,
  ensureYouTubeReadonlyToken,
  isYouTubeStudioLinked,
  requestYouTubeReadonlyToken,
  ELEVATE_YT_TOKEN_CHANGED_EVENT,
} from '../../../lib/firebase';
import { cfFetchYouTubePlaylist, type CfYouTubePlaylistItem } from '../../../lib/cloudflareApiClient';
import { getActiveAppInstituteIdOrPrimary } from '../../../lib/masterWorkspace';
import { formatDurationLabel } from '../../../lms/videoMetadataService';
import { useBackHandler } from '../../../hooks/useBackNavigation';
import { useLazyList } from '../../../hooks/useLazyList';
import {
  extractYouTubePlaylistId,
  getYouTubeStudioProfile,
  saveYouTubeStudioProfile,
  fetchMyYouTubeChannels,
  fetchMyYouTubePlaylists,
  fetchYouTubePlaylistVideosOAuth,
  fetchMyYouTubeLiveBroadcasts,
  type YouTubeChannelProfile,
  type YouTubePlaylistSummary,
  type YouTubeStudioVideoItem,
} from '../../../lms/youtubeStudioBridge';

interface YouTubePlaylistImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'live' | 'lecture';
  existingVideoIds?: Set<string>;
  onSelectSingle?: (item: CfYouTubePlaylistItem) => void;
  onImportMultiple?: (items: CfYouTubePlaylistItem[]) => Promise<void> | void;
}

type BrowserTab = 'live_streams' | 'playlists';

function handleThumbError(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (img.src.includes('maxresdefault.jpg')) {
    img.src = img.src.replace('maxresdefault.jpg', 'hqdefault.jpg');
  } else if (img.src.includes('hqdefault.jpg')) {
    img.src = img.src.replace('hqdefault.jpg', 'mqdefault.jpg');
  } else if (img.src.includes('i.ytimg.com')) {
    img.src = img.src.replace('i.ytimg.com', 'img.youtube.com');
  }
}

function getFolderAccentColor(priv: 'public' | 'unlisted' | 'private', isUploads?: boolean): string {
  if (isUploads) return '#0b57d0';
  if (priv === 'unlisted') return '#d97706';
  if (priv === 'private') return '#64748b';
  return '#059669';
}

function formatYouTubeStudioError(err?: string): string | null {
  if (!err) return null;
  if (/not enabled for live streaming/i.test(err)) {
    return 'YouTube Live Streaming is not enabled on this channel yet (requires 1-time phone verification + 24-hour YouTube Studio activation). Meanwhile, open Playlists to pick any uploaded or unlisted video.';
  }
  return err;
}

export const YouTubePlaylistImportModal: React.FC<YouTubePlaylistImportModalProps> = ({
  isOpen,
  onClose,
  mode,
  existingVideoIds,
  onSelectSingle,
  onImportMultiple,
}) => {
  const [ytToken, setYtToken] = useState<string | null>(null);
  const [channels, setChannels] = useState<YouTubeChannelProfile[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [playlists, setPlaylists] = useState<YouTubePlaylistSummary[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<YouTubePlaylistSummary | null>(null);
  const [browserTab, setBrowserTab] = useState<BrowserTab>(
    mode === 'live' ? 'live_streams' : 'playlists'
  );
  const [isDesktopGuide, setIsDesktopGuide] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  // Manual URL fallback (works via Cloudflare API Key without OAuth)
  const [playlistInput, setPlaylistInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showManualFallback, setShowManualFallback] = useState(false);

  const [items, setItems] = useState<YouTubeStudioVideoItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [accountRefreshTrigger, setAccountRefreshTrigger] = useState(0);
  const [isImporting, setIsImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onResize = () => setIsDesktopGuide(window.innerWidth >= 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Hardware back / Escape support: step up from opened playlist folder first, then close screen
  useBackHandler({
    isOpen,
    priority: 80,
    id: `yt_studio_fullpage_${mode}`,
    onBack: () => {
      if (selectedPlaylist) {
        setSelectedPlaylist(null);
        setItems([]);
        setSelectedIds([]);
        setSearchQuery('');
        return;
      }
      onClose();
    },
  });

  useEffect(() => {
    if (!isOpen) return;
    const prof = getYouTubeStudioProfile();
    const initialPlaylist =
      mode === 'live'
        ? prof.livePlaylistUrl || prof.vodPlaylistUrl
        : prof.vodPlaylistUrl || prof.livePlaylistUrl;
    setPlaylistInput(initialPlaylist || '');
    setApiKeyInput(prof.apiKey || '');
    setErrorMsg(null);
    setSelectedIds([]);
    setSelectedPlaylist(null);
    setSearchQuery('');
    setBrowserTab(mode === 'live' ? 'live_streams' : 'playlists');

    const cached = getCachedYouTubeReadonlyToken();
    setYtToken(cached);

    if (cached) {
      void loadStudioAccountLibrary(cached, mode === 'live' ? 'live_streams' : 'playlists');
    } else if (isYouTubeStudioLinked()) {
      setIsLoading(true);
      void ensureYouTubeReadonlyToken().then((refreshed) => {
        if (refreshed) {
          setYtToken(refreshed);
          void loadStudioAccountLibrary(refreshed, mode === 'live' ? 'live_streams' : 'playlists');
        } else {
          setIsLoading(false);
          if (initialPlaylist) {
            setShowManualFallback(true);
            void handleFetchByUrl(initialPlaylist, prof.apiKey || '', false);
          }
        }
      });
    } else if (initialPlaylist) {
      setShowManualFallback(true);
      void handleFetchByUrl(initialPlaylist, prof.apiKey || '', false);
    } else {
      setItems([]);
      setPlaylists([]);
      setChannels([]);
    }

    const onTokenChanged = () => {
      const next = getCachedYouTubeReadonlyToken();
      if (next) setYtToken(next);
    };
    window.addEventListener(ELEVATE_YT_TOKEN_CHANGED_EVENT, onTokenChanged);
    return () => window.removeEventListener(ELEVATE_YT_TOKEN_CHANGED_EVENT, onTokenChanged);
  }, [isOpen, mode]);

  const loadStudioAccountLibrary = async (token: string, tab: BrowserTab, didRetrySilent = false, resetChannel = false) => {
    setIsLoading(true);
    setErrorMsg(null);
    setSelectedPlaylist(null);
    setSelectedIds([]);

    const chRes = await fetchMyYouTubeChannels(token);
    if (!chRes.ok && chRes.status === 401) {
      clearYouTubeReadonlyToken(false);
      if (!didRetrySilent) {
        const silent = await requestYouTubeReadonlyToken({ interactive: false });
        if (silent.accessToken) {
          setYtToken(silent.accessToken);
          await loadStudioAccountLibrary(silent.accessToken, tab, true);
          return;
        }
      }
      setYtToken(null);
      setIsLoading(false);
      setErrorMsg('YouTube session expired. Tap Connect Studio to refresh your Studio session.');
      return;
    }

    const chList = chRes.channels;
    setChannels(chList);
    const primaryCh = (!resetChannel ? chList.find((c) => c.channelId === activeChannelId) : undefined) || chList[0];
    if (primaryCh?.channelId) {
      setActiveChannelId(primaryCh.channelId);
      saveYouTubeStudioProfile({ channelId: primaryCh.channelId, channelTitle: primaryCh.title });
    }

    const [plRes, liveRes] = await Promise.all([
      fetchMyYouTubePlaylists(token, primaryCh?.uploadsPlaylistId, primaryCh?.title),
      tab === 'live_streams' || mode === 'live'
        ? fetchMyYouTubeLiveBroadcasts(token)
        : Promise.resolve({ ok: true, status: 200, items: [] as YouTubeStudioVideoItem[], error: undefined }),
    ]);

    setIsLoading(false);

    if (plRes.ok) {
      setPlaylists(plRes.playlists);
    } else if (plRes.error) {
      setErrorMsg(plRes.error);
    }

    if (tab === 'live_streams') {
      if (liveRes.ok) {
        setItems(liveRes.items);
      } else if (liveRes.error) {
        setErrorMsg(formatYouTubeStudioError(liveRes.error));
      }
    } else {
      setItems([]);
    }
  };

  const handleConnectGoogleYouTube = async (switchAccount = false) => {
    setIsConnecting(true);
    setErrorMsg(null);
    const { accessToken, error } = await requestYouTubeReadonlyToken({
      interactive: true,
      switchAccount,
    });
    setIsConnecting(false);
    if (!accessToken) {
      setErrorMsg(error || 'YouTube authorization was not granted.');
      return;
    }
    setYtToken(accessToken);
    if (switchAccount) {
      setActiveChannelId('');
      setChannels([]);
      setPlaylists([]);
      setItems([]);
      setSelectedPlaylist(null);
      setSelectedIds([]);
      setAccountRefreshTrigger((prev) => prev + 1);
    }
    setShowManualFallback(false);
    await loadStudioAccountLibrary(accessToken, browserTab, false, switchAccount);
  };

  // Auto-trigger a clean library refresh after switching YouTube accounts
  useEffect(() => {
    if (!isOpen || accountRefreshTrigger === 0 || !ytToken) return;
    const timer = setTimeout(() => {
      void loadStudioAccountLibrary(ytToken, browserTab, false, true);
    }, 250);
    return () => clearTimeout(timer);
  }, [accountRefreshTrigger, isOpen, ytToken]);

  const handleOpenOAuthPlaylist = async (pl: YouTubePlaylistSummary, tokenOverride?: string) => {
    const activeToken = tokenOverride || ytToken;
    if (!activeToken) return;
    setBrowserTab('playlists');
    setShowManualFallback(false);
    setSelectedPlaylist(pl);
    setSearchQuery('');
    setSelectedIds([]);
    setIsLoading(true);
    setErrorMsg(null);

    const res = await fetchYouTubePlaylistVideosOAuth(activeToken, pl.playlistId);
    setIsLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not load playlist videos.');
      return;
    }
    const sorted =
      mode === 'live'
        ? [...res.items].sort((a, b) => {
            const rank = (s: string) => (s === 'live' ? 0 : s === 'upcoming' ? 1 : 2);
            return rank(a.liveBroadcastContent) - rank(b.liveBroadcastContent);
          })
        : res.items;
    setItems(sorted);
    if (mode === 'lecture' && onImportMultiple) {
      setSelectedIds(sorted.filter((it) => !existingVideoIds?.has(it.videoId)).map((it) => it.videoId));
    }
  };

  const handleSwitchTab = async (nextTab: BrowserTab) => {
    setBrowserTab(nextTab);
    setShowManualFallback(false);
    setSelectedPlaylist(null);
    setSearchQuery('');
    setSelectedIds([]);
    setErrorMsg(null);
    if (!ytToken) return;
    if (nextTab === 'live_streams') {
      setIsLoading(true);
      const liveRes = await fetchMyYouTubeLiveBroadcasts(ytToken);
      setIsLoading(false);
      if (liveRes.ok) {
        setItems(liveRes.items);
      } else if (liveRes.error) {
        setErrorMsg(formatYouTubeStudioError(liveRes.error));
      }
    } else {
      setItems([]);
    }
  };

  const handleFetchByUrl = async (rawUrl = playlistInput, overrideKey = apiKeyInput, forceRefresh = true) => {
    const pid = extractYouTubePlaylistId(rawUrl);
    if (!pid) {
      setErrorMsg('Paste a valid Unlisted or Public Playlist link (contains list=PL... or starts with PL...).');
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);

    if (mode === 'live') {
      saveYouTubeStudioProfile({ livePlaylistUrl: rawUrl.trim(), apiKey: overrideKey.trim() });
    } else {
      saveYouTubeStudioProfile({ vodPlaylistUrl: rawUrl.trim(), apiKey: overrideKey.trim() });
    }

    const res = await cfFetchYouTubePlaylist(pid, {
      refresh: forceRefresh,
      workspaceId: getActiveAppInstituteIdOrPrimary(),
      apiKey: overrideKey.trim() || undefined,
    });

    setIsLoading(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'Could not load playlist. Make sure playlist privacy is Unlisted or Public.');
      return;
    }

    const sorted: YouTubeStudioVideoItem[] =
      mode === 'live'
        ? [...res.items].sort((a, b) => {
            const rank = (s: string) => (s === 'live' ? 0 : s === 'upcoming' ? 1 : 2);
            return rank(a.liveBroadcastContent) - rank(b.liveBroadcastContent);
          })
        : res.items;

    setItems(sorted);
    if (mode === 'lecture' && onImportMultiple) {
      setSelectedIds(sorted.filter((it) => !existingVideoIds?.has(it.videoId)).map((it) => it.videoId));
    }
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) => it.title.toLowerCase().includes(q) || it.videoId.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  const filteredPlaylists = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter((pl) => pl.title.toLowerCase().includes(q));
  }, [playlists, searchQuery]);

  const {
    visibleItems: visiblePlaylistsList,
    hasMore: hasMorePlaylists,
    sentinelRef: playlistsSentinelRef,
  } = useLazyList(filteredPlaylists, { initialCount: 12, step: 12, resetKey: `${browserTab}:${searchQuery}` });

  const {
    visibleItems: visiblePlaylistItems,
    hasMore: hasMorePlaylistItems,
    sentinelRef: playlistItemsSentinelRef,
  } = useLazyList(filteredItems, { initialCount: 12, step: 12, resetKey: `${browserTab}:${selectedPlaylist?.playlistId || ''}:${searchQuery}` });

  const newItemsCount = useMemo(
    () => filteredItems.filter((it) => !existingVideoIds?.has(it.videoId)).length,
    [filteredItems, existingVideoIds]
  );

  if (!isOpen || typeof document === 'undefined') return null;

  const isMultiSelect = mode === 'lecture' && Boolean(onImportMultiple);

  const toggleSelect = (vid: string) => {
    setSelectedIds((prev) =>
      prev.includes(vid) ? prev.filter((id) => id !== vid) : [...prev, vid]
    );
  };

  const handleBulkImport = async () => {
    if (!onImportMultiple || selectedIds.length === 0) return;
    const chosen = items.filter((it) => selectedIds.includes(it.videoId));
    setIsImporting(true);
    try {
      await onImportMultiple(chosen);
      onClose();
    } finally {
      setIsImporting(false);
    }
  };

  const renderPrivacyBadge = (priv?: 'public' | 'unlisted' | 'private') => {
    if (!priv) return null;
    if (priv === 'unlisted') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
          <EyeOff className="w-2.5 h-2.5" />
          <span>Unlisted</span>
        </span>
      );
    }
    if (priv === 'private') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-500/12 text-slate-600 dark:text-slate-300 text-[10px] font-bold">
          <Lock className="w-2.5 h-2.5" />
          <span>Private</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
        <Globe className="w-2.5 h-2.5" />
        <span>Public</span>
      </span>
    );
  };

  const activeChannel = channels.find((c) => c.channelId === activeChannelId) || channels[0];
  // Show Batches-style Folder View whenever on Playlists tab without a drilled-in playlist folder (both Mobile & Desktop!)
  const showingPlaylistFolders = Boolean(
    ytToken && browserTab === 'playlists' && !selectedPlaylist && !showManualFallback
  );

  const content = (
    <div
      className="fixed inset-0 z-[200] w-screen h-[100dvh] bg-white dark:bg-[#0b0c10] text-[#1f1f1f] dark:text-[#e3e3e3] flex flex-col overflow-hidden select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Elevate Studio Library"
    >
      {/* PLAIN WHITE STICKY HEADER (Matches BatchDetailView Header Exactly) */}
      <header className="shrink-0 bg-white dark:bg-[#0b0c10] px-3 sm:px-6 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.65rem)] pb-2.5">
        <div className="flex items-center justify-between gap-2.5 sm:gap-4">
          {/* Left: Batches-Style Step-Back + Breadcrumb / Title */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                if (selectedPlaylist) {
                  setSelectedPlaylist(null);
                  setItems([]);
                  setSelectedIds([]);
                  setSearchQuery('');
                } else {
                  onClose();
                }
              }}
              aria-label="Back"
              className="p-2 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#1e2028] text-[#1f1f1f] dark:text-[#e3e3e3] border-none outline-none focus:outline-none bg-transparent cursor-pointer flex items-center justify-center transition shrink-0"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              {selectedPlaylist ? (
                <div className="flex items-center gap-1.5 min-w-0 text-xs sm:text-sm font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlaylist(null);
                      setItems([]);
                      setSelectedIds([]);
                      setSearchQuery('');
                    }}
                    className="px-2 py-1 rounded-lg bg-[#f0f4f9] dark:bg-[#16181f] text-slate-600 dark:text-zinc-300 hover:text-[#0b57d0] dark:hover:text-[#a8c7fa] border-none outline-none focus:outline-none cursor-pointer shrink-0"
                  >
                    Playlists
                  </button>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate font-extrabold text-[#0b57d0] dark:text-[#a8c7fa]">
                    {selectedPlaylist.title}
                  </span>
                </div>
              ) : (
                <div className="min-w-0">
                  <h1 className="text-base sm:text-lg font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3] truncate">
                    {mode === 'live' ? 'Pick Live Stream' : 'All Playlists & Sync'}
                  </h1>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate hidden sm:block">
                    {activeChannel?.title
                      ? `${activeChannel.title} · Select playlist or stream`
                      : 'Select any playlist or unlisted live stream'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Center (Desktop & Tablet): Clean Tonal Search Pill */}
          <div className="hidden md:flex flex-1 max-w-md items-center bg-[#f0f4f9] dark:bg-[#16181f] rounded-full px-4 py-2 gap-2.5">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                showingPlaylistFolders
                  ? 'Search playlists...'
                  : 'Search videos or live streams...'
              }
              className="flex-1 bg-transparent text-xs sm:text-sm font-medium text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-slate-400 border-none outline-none focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="w-5 h-5 rounded-full bg-black/10 dark:bg-white/10 text-slate-600 dark:text-zinc-300 flex items-center justify-center border-none outline-none focus:outline-none cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Right Controls: Sync URL, Refresh, Profile / Connect */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowManualFallback((p) => !p)}
              className={`px-3 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 border-none outline-none focus:outline-none cursor-pointer transition active:scale-95 ${
                showManualFallback
                  ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49]'
                  : 'bg-[#f0f4f9] dark:bg-[#16181f] text-slate-700 dark:text-zinc-200 hover:bg-[#e5e9f0] dark:hover:bg-[#1e2028]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sync URL</span>
            </button>

            {ytToken ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    selectedPlaylist
                      ? void handleOpenOAuthPlaylist(selectedPlaylist)
                      : void loadStudioAccountLibrary(ytToken, browserTab)
                  }
                  disabled={isLoading}
                  aria-label="Refresh YouTube library"
                  className="w-9 h-9 rounded-full bg-[#f0f4f9] dark:bg-[#16181f] hover:bg-[#e5e9f0] dark:hover:bg-[#1e2028] text-slate-700 dark:text-zinc-200 flex items-center justify-center border-none outline-none focus:outline-none cursor-pointer active:scale-95 transition"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                </button>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsProfileMenuOpen((prev) => !prev)}
                    disabled={isConnecting}
                    aria-label="YouTube account menu"
                    className="px-2.5 sm:px-3 py-1.5 rounded-full bg-[#f0f4f9] dark:bg-[#16181f] hover:bg-[#e5e9f0] dark:hover:bg-[#1e2028] text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center gap-2 border-none outline-none focus:outline-none cursor-pointer active:scale-95 transition"
                  >
                    {activeChannel?.thumbnailUrl ? (
                      <img
                        src={activeChannel.thumbnailUrl}
                        alt={activeChannel.title}
                        className="w-6 h-6 rounded-full object-cover"
                      />
                    ) : (
                      <Youtube className="w-4 h-4 text-red-500" />
                    )}
                    <span className="hidden sm:inline max-w-[115px] truncate">
                      {isConnecting ? 'Switching...' : activeChannel?.title || 'Account'}
                    </span>
                  </button>

                  {isProfileMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setIsProfileMenuOpen(false)}
                      />
                      <div className="absolute right-0 top-full mt-2 w-60 rounded-2xl bg-white dark:bg-[#1e2028] shadow-[0_8px_28px_rgba(0,0,0,0.16)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.6)] ring-1 ring-black/[0.06] dark:ring-white/[0.08] p-2.5 z-50 space-y-2">
                        <div className="flex items-center gap-2.5 px-1.5 py-1">
                          {activeChannel?.thumbnailUrl ? (
                            <img
                              src={activeChannel.thumbnailUrl}
                              alt={activeChannel.title}
                              className="w-8 h-8 rounded-full object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-red-50 dark:bg-red-950/40 flex items-center justify-center shrink-0">
                              <Youtube className="w-4 h-4 text-red-500" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {activeChannel?.title || 'YouTube Studio'}
                            </p>
                            <p className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                              Connected Account
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setIsProfileMenuOpen(false);
                            void handleConnectGoogleYouTube(true);
                          }}
                          disabled={isConnecting}
                          className="w-full px-3 py-2 rounded-xl bg-[#d3e3fd] hover:bg-[#c2e7ff] active:scale-[0.98] dark:bg-[#004a77] dark:hover:bg-[#005a92] text-[#041e49] dark:text-[#c2e7ff] text-xs font-bold flex items-center justify-center gap-1.5 border-none outline-none cursor-pointer transition-all"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isConnecting ? 'animate-spin' : ''}`} />
                          <span>Change YouTube Account</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnectGoogleYouTube(false)}
                disabled={isConnecting}
                className="px-4 py-2 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:text-[#041e49] text-white text-xs font-bold flex items-center gap-1.5 border-none outline-none focus:outline-none cursor-pointer active:scale-95 transition disabled:opacity-60"
              >
                <Youtube className="w-4 h-4" />
                <span>{isConnecting ? 'Connecting...' : 'Connect Studio'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Mobile Search Pill (< md) */}
        <div className="md:hidden mt-2 flex items-center bg-[#f0f4f9] dark:bg-[#16181f] rounded-full px-3.5 py-2 gap-2">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={showingPlaylistFolders ? 'Search playlists...' : 'Search videos & live streams...'}
            className="flex-1 bg-transparent text-xs font-medium text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-slate-400 border-none outline-none focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="w-5 h-5 rounded-full bg-black/10 dark:bg-white/10 text-slate-600 dark:text-zinc-300 flex items-center justify-center border-none outline-none focus:outline-none cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Mobile & Tablet Top Segmented Toggle (Batches Videos/Notes/Tests Toggle Style) */}
        {ytToken && (
          <div className="lg:hidden mt-2.5 flex items-center gap-2 overflow-x-auto pb-0.5">
            <div className="flex items-center p-1 bg-[#f0f4f9] dark:bg-[#16181f] rounded-full shrink-0">
              <button
                type="button"
                onClick={() => void handleSwitchTab('live_streams')}
                className={`h-8 px-3.5 rounded-full text-xs font-bold flex items-center gap-1.5 border-none outline-none focus:outline-none cursor-pointer transition ${
                  browserTab === 'live_streams' && !showManualFallback
                    ? 'bg-[#0b57d0] text-white shadow-xs'
                    : 'bg-transparent text-slate-700 dark:text-zinc-300'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Live Streams</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSwitchTab('playlists')}
                className={`h-8 px-3.5 rounded-full text-xs font-bold flex items-center gap-1.5 border-none outline-none focus:outline-none cursor-pointer transition ${
                  browserTab === 'playlists' && !showManualFallback
                    ? 'bg-[#0b57d0] text-white shadow-xs'
                    : 'bg-transparent text-slate-700 dark:text-zinc-300'
                }`}
              >
                <Folder className="w-3.5 h-3.5" />
                <span>Playlists ({playlists.length})</span>
              </button>
            </div>

            {channels.length > 1 &&
              channels.map((ch) => {
                const active = ch.channelId === activeChannelId;
                return (
                  <button
                    key={ch.channelId}
                    type="button"
                    onClick={() => {
                      setActiveChannelId(ch.channelId);
                      saveYouTubeStudioProfile({ channelId: ch.channelId, channelTitle: ch.title });
                      void loadStudioAccountLibrary(ytToken, browserTab);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 shrink-0 border-none outline-none focus:outline-none cursor-pointer transition ${
                      active
                        ? 'bg-[#d3e3fd] text-[#0b57d0] dark:bg-[#0842a0]/50 dark:text-[#a8c7fa]'
                        : 'bg-[#f0f4f9] dark:bg-[#16181f] text-slate-600 dark:text-zinc-300'
                    }`}
                  >
                    {ch.thumbnailUrl && (
                      <img src={ch.thumbnailUrl} alt={ch.title} className="w-4 h-4 rounded-full object-cover" />
                    )}
                    <span>{ch.title}</span>
                  </button>
                );
              })}
          </div>
        )}
      </header>

      {/* BODY: DESKTOP FULL-FRAME SIDEBAR RAIL (lg+) + PLAIN WHITE BATCHES CANVAS */}
      <div className="flex-1 flex min-h-0 overflow-hidden bg-white dark:bg-[#0b0c10]">
        {/* DESKTOP FULL-FRAME SIDEBAR (Matches Desktop Studio Navigation) */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-[#f0f4f9]/70 dark:bg-[#13151b] m-3 mt-1 mr-0 rounded-3xl p-3.5 gap-4 overflow-y-auto">
          {ytToken ? (
            <>
              {/* Channel Profiles */}
              <div className="space-y-1.5">
                <div className="px-2 flex items-center justify-between">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Channel Profiles
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleConnectGoogleYouTube(true)}
                    disabled={isConnecting}
                    className="text-[11px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] bg-transparent border-none outline-none focus:outline-none cursor-pointer p-0"
                  >
                    Switch
                  </button>
                </div>

                {channels.map((ch) => {
                  const active = ch.channelId === activeChannelId;
                  return (
                    <button
                      key={ch.channelId}
                      type="button"
                      onClick={() => {
                        setActiveChannelId(ch.channelId);
                        saveYouTubeStudioProfile({ channelId: ch.channelId, channelTitle: ch.title });
                        void loadStudioAccountLibrary(ytToken, browserTab);
                      }}
                      className={`w-full px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left border-none outline-none focus:outline-none cursor-pointer transition ${
                        active
                          ? 'bg-white dark:bg-[#1e2028] text-[#0b57d0] dark:text-[#a8c7fa] shadow-xs'
                          : 'bg-transparent text-slate-700 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-[#1e2028]/60'
                      }`}
                    >
                      {ch.thumbnailUrl ? (
                        <img src={ch.thumbnailUrl} alt={ch.title} className="w-8 h-8 rounded-full object-cover shrink-0" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center shrink-0">
                          <Youtube className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-extrabold truncate">{ch.title}</div>
                        <div className="text-[10px] font-semibold opacity-75 truncate">
                          {ch.customUrl || 'Connected'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Navigation Pills */}
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => void handleSwitchTab('live_streams')}
                  className={`w-full px-3.5 py-2.5 rounded-2xl flex items-center gap-2.5 text-xs font-bold border-none outline-none focus:outline-none cursor-pointer transition ${
                    browserTab === 'live_streams' && !showManualFallback
                      ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49] shadow-xs'
                      : 'bg-white/60 dark:bg-[#1e2028]/60 text-slate-700 dark:text-zinc-300 hover:bg-white dark:hover:bg-[#1e2028]'
                  }`}
                >
                  <Radio className="w-4 h-4 shrink-0" />
                  <span className="truncate">Live &amp; Scheduled</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSwitchTab('playlists')}
                  className={`w-full px-3.5 py-2.5 rounded-2xl flex items-center gap-2.5 text-xs font-bold border-none outline-none focus:outline-none cursor-pointer transition ${
                    browserTab === 'playlists' && !selectedPlaylist && !showManualFallback
                      ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49] shadow-xs'
                      : 'bg-white/60 dark:bg-[#1e2028]/60 text-slate-700 dark:text-zinc-300 hover:bg-white dark:hover:bg-[#1e2028]'
                  }`}
                >
                  <Folder className="w-4 h-4 shrink-0" />
                  <span className="truncate">Playlists ({playlists.length})</span>
                </button>
              </div>

              {/* Quick Playlists List */}
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-2 mb-1.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Playlists
                  </span>
                </div>
                <div className="flex-1 overflow-y-auto space-y-1 pr-0.5">
                  {playlists.map((pl) => {
                    const isActive =
                      browserTab === 'playlists' &&
                      !showManualFallback &&
                      selectedPlaylist?.playlistId === pl.playlistId;
                    return (
                      <button
                        key={pl.playlistId}
                        type="button"
                        onClick={() => void handleOpenOAuthPlaylist(pl)}
                        className={`w-full px-3 py-2 rounded-2xl flex items-center justify-between gap-2 text-left text-xs font-bold border-none outline-none focus:outline-none cursor-pointer transition ${
                          isActive
                            ? 'bg-[#d3e3fd] text-[#0b57d0] dark:bg-[#0842a0]/45 dark:text-[#a8c7fa]'
                            : 'bg-transparent text-slate-700 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-[#1e2028]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Folder
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: getFolderAccentColor(pl.privacyStatus, pl.isUploads) }}
                          />
                          <span className="truncate">{pl.title}</span>
                        </span>
                        {!pl.isUploads && (
                          <span className="text-[10px] tabular-nums text-slate-500 dark:text-zinc-400 shrink-0">
                            {pl.itemCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="p-4 rounded-2xl bg-white dark:bg-[#1e2028] space-y-3 shadow-xs">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                <span className="text-xs font-extrabold">Connect YouTube Studio</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-zinc-400 leading-relaxed">
                Browse your Studio playlists &amp; live streams cleanly — students are never asked for YouTube permissions.
              </p>
              <button
                type="button"
                onClick={() => void handleConnectGoogleYouTube(false)}
                disabled={isConnecting}
                className="w-full py-2.5 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:text-[#041e49] text-white text-xs font-bold border-none outline-none focus:outline-none cursor-pointer transition active:scale-95 disabled:opacity-60"
              >
                {isConnecting ? 'Authorizing...' : 'Connect Studio'}
              </button>
            </div>
          )}
        </aside>

        {/* RIGHT FULL-FRAME PLAIN WHITE BATCHES CONTENT CANVAS */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-white dark:bg-[#0b0c10]">
          {/* Manual Playlist URL Sync Bar (Optional / Fallback) */}
          {(showManualFallback || (!ytToken && !isConnecting && playlists.length === 0 && items.length === 0)) && (
            <div className="px-3.5 sm:px-6 pt-3 pb-1 shrink-0">
              <div className="p-3.5 rounded-3xl bg-[#f0f4f9] dark:bg-[#16181f] space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={playlistInput}
                    onChange={(e) => setPlaylistInput(e.target.value)}
                    placeholder="Paste Unlisted Playlist URL (e.g. https://youtube.com/playlist?list=PL...)"
                    className="flex-1 px-4 py-2.5 rounded-full bg-white dark:bg-[#1e2028] text-xs text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-slate-400 border-none outline-none focus:outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleFetchByUrl(playlistInput, apiKeyInput, true)}
                    disabled={isLoading}
                    className="px-5 py-2.5 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:text-[#041e49] text-white text-xs font-bold flex items-center justify-center gap-1.5 border-none outline-none focus:outline-none cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                    <span>Sync Playlist</span>
                  </button>
                </div>
                {apiKeyInput && (
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <input
                      type="password"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder="Optional YouTube Data API v3 Key"
                      className="flex-1 px-3.5 py-2 rounded-full bg-white dark:bg-[#1e2028] text-[11px] text-[#1f1f1f] dark:text-[#e3e3e3] border-none outline-none focus:outline-none font-mono"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Contextual Subheader & Multi-Select Pill Bar */}
          <div className="px-3.5 sm:px-6 pt-3 pb-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="min-w-0 flex items-center gap-2">
              {selectedPlaylist ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlaylist(null);
                    setItems([]);
                    setSelectedIds([]);
                    setSearchQuery('');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#f0f4f9] dark:bg-[#16181f] text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#e5e9f0] dark:hover:bg-[#1e2028] border-none outline-none focus:outline-none cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>All Playlists</span>
                </button>
              ) : (
                <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-500 dark:text-zinc-400 truncate">
                  {showManualFallback
                    ? 'Playlist URL Sync'
                    : browserTab === 'live_streams'
                      ? 'Live & Scheduled Streams'
                      : `Playlists (${filteredPlaylists.length})`}
                </h2>
              )}
            </div>

            {isMultiSelect && !showingPlaylistFolders && filteredItems.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setSelectedIds(filteredItems.map((it) => it.videoId))}
                  className="px-3 py-1.5 rounded-full bg-[#f0f4f9] dark:bg-[#16181f] hover:bg-[#e5e9f0] dark:hover:bg-[#1e2028] text-[#1f1f1f] dark:text-[#e3e3e3] border-none outline-none focus:outline-none cursor-pointer"
                >
                  Select All ({filteredItems.length})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      filteredItems
                        .filter((it) => !existingVideoIds?.has(it.videoId))
                        .map((it) => it.videoId)
                    )
                  }
                  className="px-3 py-1.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-none outline-none focus:outline-none cursor-pointer"
                >
                  Only New ({newItemsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-3 py-1.5 rounded-full bg-[#f0f4f9]/70 dark:bg-[#16181f]/70 text-slate-500 dark:text-zinc-400 border-none outline-none focus:outline-none cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="mx-3.5 sm:mx-6 mb-2.5 p-3 rounded-2xl bg-amber-500/15 text-amber-800 dark:text-amber-200 text-xs font-semibold flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              {browserTab === 'live_streams' && playlists.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleSwitchTab('playlists')}
                  className="px-3 py-1.5 rounded-full bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-100 text-[11px] font-bold border-none outline-none focus:outline-none cursor-pointer shrink-0"
                >
                  Open Playlists ({playlists.length})
                </button>
              )}
            </div>
          )}

          {/* MAIN SCROLLABLE AREA: BATCHES PLAYLISTS + BATCHES VIDEO LIST */}
          <div className="flex-1 overflow-y-auto px-3 sm:px-6 pt-0.5 pb-24">
            {showingPlaylistFolders ? (
              filteredPlaylists.length === 0 ? (
                <div className="py-16 text-center text-xs font-medium text-slate-500 dark:text-zinc-400">
                  {isLoading ? 'Loading your playlists...' : 'No playlists found on this channel.'}
                </div>
              ) : (
                /* EXACT BATCHES FOLDER LIST (2-Col on md+, Full Width on Mobile, Soft Hover, Tinted Folder Circle) */
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 sm:gap-x-8 gap-y-1 max-w-6xl">
                  {visiblePlaylistsList.map((pl, plIdx) => {
                    const accent = getFolderAccentColor(pl.privacyStatus, pl.isUploads);
                    return (
                      <div
                        key={pl.playlistId}
                        onClick={() => void handleOpenOAuthPlaylist(pl)}
                        className={`py-3 sm:py-3.5 px-2.5 sm:px-3.5 rounded-2xl bg-transparent hover:bg-slate-50 dark:hover:bg-zinc-900/60 cursor-pointer transition-colors duration-150 flex items-center justify-between gap-3 group ${plIdx >= 10 ? 'virtual-item-render' : ''}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div
                            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
                            style={{ backgroundColor: `${accent}18` }}
                          >
                            <Folder className="w-5 h-5" style={{ color: accent }} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="text-sm sm:text-[14.5px] font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] transition truncate leading-snug">
                              {pl.title}
                            </h4>
                            <div className="flex items-center gap-2 text-[11.5px] sm:text-xs text-slate-600 dark:text-zinc-400 font-medium tabular-nums mt-0.5">
                              <span>{pl.isUploads ? 'All Channel Videos' : `${pl.itemCount} Videos`}</span>
                              <span>•</span>
                              {renderPrivacyBadge(pl.privacyStatus)}
                            </div>
                          </div>
                        </div>

                        <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] transition shrink-0" />
                      </div>
                    );
                  })}
                  {hasMorePlaylists && <div ref={playlistsSentinelRef} className="col-span-full h-8 w-full" aria-hidden="true" />}
                </div>
              )
            ) : filteredItems.length === 0 ? (
              <div className="py-16 text-center text-xs font-medium text-slate-500 dark:text-zinc-400 max-w-md mx-auto space-y-3">
                {isLoading ? (
                  <p>Loading streams &amp; videos from YouTube Studio...</p>
                ) : ytToken ? (
                  <p>
                    {browserTab === 'live_streams'
                      ? 'No live or scheduled streams right now. Open Playlists to pick any unlisted stream or video.'
                      : 'This playlist has no playable videos yet.'}
                  </p>
                ) : (
                  <p>
                    Tap <strong>Connect Studio</strong> above to see your playlists and pick live streams inside Elevate.
                  </p>
                )}
              </div>
            ) : (
              /* EXACT BATCHES VIDEO LIST ROWS (Full 16:9 Thumbnail Left + Title/Meta/Tags Middle + Action Right) */
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-1.5 max-w-6xl">
                {visiblePlaylistItems.map((item, itemIdx) => {
                  const alreadyAdded = existingVideoIds?.has(item.videoId);
                  const isSelected = selectedIds.includes(item.videoId);
                  const isLive = item.liveBroadcastContent === 'live';
                  const isUpcoming = item.liveBroadcastContent === 'upcoming';

                  return (
                    <div
                      key={item.videoId}
                      onClick={() => {
                        if (isMultiSelect) {
                          toggleSelect(item.videoId);
                        } else {
                          onSelectSingle?.(item);
                          onClose();
                        }
                      }}
                      className={`group cursor-pointer transition-colors p-2.5 sm:p-3 rounded-2xl flex flex-row items-center justify-between gap-3 sm:gap-4 ${
                        itemIdx >= 8 ? 'virtual-item-render' : ''
                      } ${
                        isSelected
                          ? 'bg-[#d3e3fd]/55 dark:bg-[#0842a0]/30'
                          : 'bg-transparent hover:bg-slate-50 dark:hover:bg-zinc-900/60'
                      }`}
                    >
                      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                        {/* Batches-Style 16:9 Thumbnail (Rounded-xl / Rounded-2xl) */}
                        <div className="relative w-36 sm:w-44 md:w-48 aspect-video shrink-0 rounded-xl sm:rounded-2xl overflow-hidden bg-slate-900/10 dark:bg-black/40 shadow-xs">
                          <img
                            src={`https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`}
                            alt={item.title}
                            loading={itemIdx >= 8 ? 'lazy' : 'eager'}
                            decoding="async"
                            onError={handleThumbError}
                            className="w-full h-full object-cover"
                          />

                          {/* Top-Left Status Tag */}
                          {isLive ? (
                            <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-600 text-white font-bold text-[9px] uppercase shadow-xs">
                              <Radio className="w-2.5 h-2.5 animate-pulse" />
                              <span>LIVE</span>
                            </span>
                          ) : isUpcoming ? (
                            <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-amber-500 text-white font-bold text-[9px] uppercase shadow-xs">
                              Scheduled
                            </span>
                          ) : alreadyAdded ? (
                            <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[9px] shadow-xs">
                              Added
                            </span>
                          ) : null}

                          {/* Bottom-Right Duration Chip (Exact Batches Style) */}
                          {item.durationSeconds > 0 && !isLive && (
                            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/80 tabular-nums text-[9.5px] text-white font-bold shadow-xs">
                              {formatDurationLabel(item.durationSeconds, true)}
                            </span>
                          )}

                          {/* Hover Play Circle */}
                          <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition duration-200 bg-black/30 pointer-events-none">
                            <div
                              className={`w-8 h-8 rounded-full text-white flex items-center justify-center shadow-lg ${
                                isLive ? 'bg-red-600' : 'bg-[#0b57d0]'
                              }`}
                            >
                              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                            </div>
                          </div>
                        </div>

                        {/* Title, Channel & Borderless Tags */}
                        <div className="min-w-0 flex-1 py-0.5 space-y-1">
                          <h4 className="text-sm sm:text-[14.5px] font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] transition line-clamp-2 leading-snug">
                            {item.title}
                          </h4>
                          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
                            <span className="truncate max-w-[150px] sm:max-w-[200px]">
                              {item.channelTitle || activeChannel?.title || 'YouTube Studio'}
                            </span>
                            {renderPrivacyBadge(item.privacyStatus)}
                          </div>
                        </div>
                      </div>

                      {/* Right Selection Pill / Action */}
                      <div className="shrink-0">
                        {isMultiSelect ? (
                          <div
                            className={`w-7 h-7 rounded-full flex items-center justify-center transition ${
                              isSelected
                                ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49]'
                                : 'bg-[#f0f4f9] dark:bg-[#1e2028] text-slate-400'
                            }`}
                          >
                            {isSelected ? (
                              <Check className="w-4 h-4 stroke-[2.75]" />
                            ) : (
                              <span className="w-2.5 h-2.5 rounded-full bg-slate-300 dark:bg-zinc-600" />
                            )}
                          </div>
                        ) : (
                          <span
                            className={`px-3 py-1.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition ${
                              mode === 'live'
                                ? 'bg-red-500/12 text-red-600 dark:text-red-400 group-hover:bg-red-600 group-hover:text-white'
                                : 'bg-[#d3e3fd]/80 text-[#0b57d0] dark:bg-[#0842a0]/40 dark:text-[#a8c7fa] group-hover:bg-[#0b57d0] group-hover:text-white'
                            }`}
                          >
                            <span>{mode === 'live' ? 'Go Live' : 'Use'}</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
                {hasMorePlaylistItems && <div ref={playlistItemsSentinelRef} className="col-span-full h-8 w-full" aria-hidden="true" />}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* ELEVATE MATERIAL-3 BOTTOM BULK IMPORT BAR */}
      {isMultiSelect && !showingPlaylistFolders && items.length > 0 && (
        <div className="shrink-0 px-4 sm:px-6 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.85rem)] bg-white/95 dark:bg-[#0b0c10]/95 backdrop-blur-md flex items-center justify-between gap-3 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
          <span className="text-xs sm:text-sm font-bold text-slate-700 dark:text-zinc-200">
            {selectedIds.length} lecture{selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <button
            type="button"
            onClick={() => void handleBulkImport()}
            disabled={selectedIds.length === 0 || isImporting}
            className="px-5 py-2.5 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:text-[#041e49] text-white text-xs sm:text-sm font-bold border-none outline-none focus:outline-none cursor-pointer disabled:opacity-50 active:scale-[0.98] transition shadow-sm"
          >
            {isImporting
              ? 'Importing & Cloaking...'
              : `Import ${selectedIds.length} Lecture${selectedIds.length === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
    </div>
  );

  return createPortal(content, document.body);
};
