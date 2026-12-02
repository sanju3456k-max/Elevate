import React, { useState, useEffect } from 'react';
import {
  ExternalLink,
  ListVideo,
  Settings2,
  Check,
  Radio,
  UploadCloud,
  Youtube,
  RefreshCw,
} from 'lucide-react';
import {
  getCachedYouTubeReadonlyToken,
  ensureYouTubeReadonlyToken,
  isYouTubeStudioLinked,
  requestYouTubeReadonlyToken,
  ELEVATE_YT_TOKEN_CHANGED_EVENT,
} from '../../../lib/firebase';
import { cfLookupYouTubeChannel } from '../../../lib/cloudflareApiClient';
import { getActiveAppInstituteIdOrPrimary } from '../../../lib/masterWorkspace';
import {
  getYouTubeStudioProfile,
  saveYouTubeStudioProfile,
  openYouTubeStudio,
  extractChannelId,
  fetchMyYouTubeChannels,
  type YouTubeStudioProfile,
} from '../../../lms/youtubeStudioBridge';
import { YouTubePlaylistImportModal } from './YouTubePlaylistImportModal';

interface YouTubeStudioLaunchpadStripProps {
  mode: 'live' | 'upload';
  titleToCopy?: string;
  batchId?: string;
  chapterId?: string;
  onDetectedUrl: (url: string, videoId: string) => void;
  onOpenPlaylistSync?: () => void;
}

export const YouTubeStudioLaunchpadStrip: React.FC<YouTubeStudioLaunchpadStripProps> = ({
  mode,
  titleToCopy,
  batchId,
  chapterId,
  onDetectedUrl,
  onOpenPlaylistSync,
}) => {
  const [profile, setProfile] = useState<YouTubeStudioProfile>(() => getYouTubeStudioProfile());
  const [isYtConnected, setIsYtConnected] = useState<boolean>(() =>
    Boolean(getCachedYouTubeReadonlyToken() || isYouTubeStudioLinked())
  );
  const [isConnectingYt, setIsConnectingYt] = useState(false);

  useEffect(() => {
    const syncLinkedState = () => {
      setIsYtConnected(Boolean(getCachedYouTubeReadonlyToken() || isYouTubeStudioLinked()));
      setProfile(getYouTubeStudioProfile());
    };
    window.addEventListener(ELEVATE_YT_TOKEN_CHANGED_EVENT, syncLinkedState);
    return () => window.removeEventListener(ELEVATE_YT_TOKEN_CHANGED_EVENT, syncLinkedState);
  }, []);
  const [showSetup, setShowSetup] = useState(false);
  const [internalPickerOpen, setInternalPickerOpen] = useState(false);
  const [channelInput, setChannelInput] = useState(profile.channelId || '');
  const [playlistInput, setPlaylistInput] = useState(
    mode === 'live' ? profile.livePlaylistUrl : profile.vodPlaylistUrl
  );
  const [apiKeyInput, setApiKeyInput] = useState(profile.apiKey || '');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  const handleOpenStudio = async () => {
    await openYouTubeStudio({
      mode,
      channelId: profile.channelId,
      titleToCopy,
      batchId,
      chapterId,
    });
  };

  const handleBrowseStudio = () => {
    if (!getCachedYouTubeReadonlyToken() && isYouTubeStudioLinked()) {
      void ensureYouTubeReadonlyToken();
    }
    if (onOpenPlaylistSync) {
      onOpenPlaylistSync();
    } else {
      setInternalPickerOpen(true);
    }
  };

  const handleConnectYouTube = async (switchAccount = false) => {
    setIsConnectingYt(true);
    setStatusMsg(null);
    const { accessToken, error } = await requestYouTubeReadonlyToken({
      interactive: true,
      switchAccount,
    });
    if (!accessToken) {
      setIsConnectingYt(false);
      if (error) setStatusMsg(error);
      return;
    }
    setIsYtConnected(true);
    const chRes = await fetchMyYouTubeChannels(accessToken);
    setIsConnectingYt(false);
    if (chRes.ok && chRes.channels[0]) {
      const updated = getYouTubeStudioProfile();
      setProfile(updated);
      setChannelInput(updated.channelId);
    }
    handleBrowseStudio();
  };

  const handleSaveSetup = async () => {
    setStatusMsg(null);
    let resolvedChannelId = extractChannelId(channelInput);
    let resolvedTitle = profile.channelTitle || '';
    let resolvedUploads = playlistInput.trim();

    if (resolvedChannelId && !resolvedChannelId.startsWith('UC')) {
      const lookup = await cfLookupYouTubeChannel(resolvedChannelId, {
        workspaceId: getActiveAppInstituteIdOrPrimary(),
        apiKey: apiKeyInput.trim() || undefined,
      });
      if (lookup.ok && lookup.channelId) {
        resolvedChannelId = lookup.channelId;
        resolvedTitle = lookup.title || resolvedTitle;
        if (!resolvedUploads && mode === 'upload' && lookup.uploadsPlaylistId) {
          resolvedUploads = lookup.uploadsPlaylistId;
        }
      }
    }

    const updated = saveYouTubeStudioProfile({
      channelId: resolvedChannelId,
      channelTitle: resolvedTitle,
      apiKey: apiKeyInput.trim(),
      ...(mode === 'live'
        ? { livePlaylistUrl: resolvedUploads }
        : { vodPlaylistUrl: resolvedUploads }),
    });
    setProfile(updated);
    setChannelInput(updated.channelId);
    setPlaylistInput(mode === 'live' ? updated.livePlaylistUrl : updated.vodPlaylistUrl);
    setSavedToast(true);
    setTimeout(() => {
      setSavedToast(false);
      setShowSetup(false);
    }, 900);
  };

  return (
    <div className="p-3.5 rounded-2xl bg-[#f0f4f9] dark:bg-[#1e2028] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {mode === 'live' ? (
            <Radio className="w-3.5 h-3.5 text-red-500 shrink-0" />
          ) : (
            <UploadCloud className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
          )}
          <span className="text-[11px] font-extrabold text-slate-800 dark:text-slate-100 truncate">
            YouTube Studio Launchpad
            {profile.channelTitle ? ` · ${profile.channelTitle}` : ''}
          </span>
          {isYtConnected && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold shrink-0">
              YT Linked
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {isYtConnected && (
            <button
              type="button"
              onClick={() => void handleConnectYouTube(true)}
              disabled={isConnectingYt}
              className="text-[11px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] bg-transparent border-none outline-none cursor-pointer p-0 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${isConnectingYt ? 'animate-spin' : ''}`} />
              <span>Switch YT</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSetup((prev) => !prev)}
            className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center gap-1 bg-transparent border-none outline-none cursor-pointer p-0"
          >
            <Settings2 className="w-3 h-3" />
            <span>{profile.channelId ? 'Channel Setup' : 'Link Channel'}</span>
          </button>
        </div>
      </div>

      {/* Borderless Action Pills */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleOpenStudio()}
          className={`px-3.5 py-2 rounded-full text-[11px] font-bold flex items-center gap-1.5 border-none outline-none cursor-pointer transition active:scale-[0.98] shadow-xs ${
            mode === 'live'
              ? 'bg-red-600 hover:bg-red-700 text-white'
              : 'bg-[#0b57d0] hover:bg-[#0842a0] text-white'
          }`}
        >
          <ExternalLink className="w-3 h-3" />
          <span>{mode === 'live' ? 'Open Studio (Go Live)' : 'Open Studio (Upload)'}</span>
        </button>

        {!isYtConnected && (
          <button
            type="button"
            onClick={() => void handleConnectYouTube(false)}
            disabled={isConnectingYt}
            className="px-3.5 py-2 rounded-full bg-white dark:bg-[#1e2028] text-slate-800 dark:text-white hover:bg-white/80 dark:hover:bg-white/10 text-[11px] font-bold flex items-center gap-1.5 border-none outline-none cursor-pointer transition active:scale-[0.98] shadow-xs"
          >
            <Youtube className="w-3.5 h-3.5 text-red-600" />
            <span>
              {isConnectingYt
                ? 'Connecting Google...'
                : mode === 'live'
                  ? 'Connect YouTube & Pick Live'
                  : 'Connect YouTube & Browse Playlists'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={handleBrowseStudio}
          className="px-3.5 py-2 rounded-full bg-white dark:bg-[#1e2028] text-slate-700 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-white/10 text-[11px] font-bold flex items-center gap-1.5 border-none outline-none cursor-pointer transition active:scale-[0.98] shadow-xs"
        >
          <ListVideo className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
          <span>{mode === 'live' ? 'Pick from Live Playlist' : 'All Playlists & Sync'}</span>
        </button>
      </div>

      {statusMsg && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">{statusMsg}</p>
      )}

      {/* Borderless Nested Surface Channel Setup */}
      {showSetup && (
        <div className="p-3 rounded-2xl bg-white/80 dark:bg-[#1e2028] space-y-2 shadow-xs">
          <input
            type="text"
            value={channelInput}
            onChange={(e) => setChannelInput(e.target.value)}
            placeholder="Channel ID (UC...) or @Handle (for direct Studio Go Live / Upload link)"
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#16181f] text-[11px] text-slate-900 dark:text-white border-none outline-none font-mono"
          />
          <input
            type="text"
            value={playlistInput}
            onChange={(e) => setPlaylistInput(e.target.value)}
            placeholder={
              mode === 'live'
                ? 'Default Unlisted Live Playlist URL (optional fallback)'
                : 'Default Unlisted Course Playlist URL (optional fallback)'
            }
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#16181f] text-[11px] text-slate-900 dark:text-white border-none outline-none font-mono"
          />
          <input
            type="password"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder="Optional YouTube Data API v3 Key (if not using Google Sign-In)"
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#16181f] text-[11px] text-slate-900 dark:text-white border-none outline-none font-mono"
          />
          <div className="flex items-center justify-end gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setShowSetup(false)}
              className="px-3 py-1.5 rounded-full bg-transparent text-slate-500 text-[11px] font-bold border-none outline-none cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSaveSetup()}
              className="px-4 py-1.5 rounded-full bg-[#0b57d0] text-white text-[11px] font-bold flex items-center gap-1 border-none outline-none cursor-pointer"
            >
              {savedToast ? <Check className="w-3 h-3" /> : null}
              <span>{savedToast ? 'Saved!' : 'Save Studio Setup'}</span>
            </button>
          </div>
        </div>
      )}

      {!onOpenPlaylistSync && (
        <YouTubePlaylistImportModal
          isOpen={internalPickerOpen}
          onClose={() => setInternalPickerOpen(false)}
          mode={mode === 'live' ? 'live' : 'lecture'}
          onSelectSingle={(item) => {
            onDetectedUrl(`https://www.youtube.com/watch?v=${item.videoId}`, item.videoId);
          }}
        />
      )}
    </div>
  );
};
