import React, { useState, useEffect } from 'react';
import {
  Radio,
  Check,
  CheckSquare,
  Square,
  ShieldCheck,
  Play,
  ChevronLeft,
  Maximize2,
  Power,
  ChevronDown,
  ChevronUp,
  Eye,
  X,
  Users,
  Clock,
} from 'lucide-react';
import { useApp } from '../../../lms/LmsContext';
import {
  extractYouTubeId,
  obfuscateVideoKey,
  deobfuscateVideoKey,
  decryptLiveVideoPayload,
  getLectureThumbnailUrl,
} from '../../../lms/security';
import { fetchVideoMetadata } from '../../../lms/videoMetadataService';
import {
  ELEVATE_YT_SHARE_EVENT,
  consumePendingSharedYouTubePayload,
  getPendingStudioDraft,
  clearPendingStudioDraft,
  type SharedYouTubePayload,
} from '../../../lms/youtubeStudioBridge';
import { CloakedVideoPlayer } from '../player/CloakedVideoPlayer';
import { YouTubeStudioLaunchpadStrip } from './YouTubeStudioLaunchpadStrip';
import { YouTubePlaylistImportModal } from './YouTubePlaylistImportModal';

function formatStartedTime(iso?: string): string {
  if (!iso) return 'Live now';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return 'Live now';
    return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Live now';
  }
}

export const LiveClassManagerPanel: React.FC<{
  onOpenLiveRoom?: (id: string) => void;
  onBack?: () => void;
}> = ({
  onOpenLiveRoom,
  onBack,
}) => {
  const {
    batches,
    chapters,
    user,
    liveClasses,
    startLiveClass,
    stopLiveClass,
    refreshLiveClasses,
    setActiveLiveClassId,
    showSecurityToast,
  } = useApp();

  useEffect(() => {
    void refreshLiveClasses(true);
  }, [refreshLiveClasses]);

  const [isComposerExpanded, setIsComposerExpanded] = useState(false);
  const [liveUrlInput, setLiveUrlInput] = useState('');
  const [detectedLiveYtId, setDetectedLiveYtId] = useState<string | null>(null);
  const [liveTitleInput, setLiveTitleInput] = useState('');
  const [liveDescInput, setLiveDescInput] = useState('');
  const [liveInstructorInput, setLiveInstructorInput] = useState('Elevate Labs Faculty');
  const [liveTargetBatchIds, setLiveTargetBatchIds] = useState<string[]>(() =>
    batches[0]?.id ? [batches[0].id] : []
  );
  const [autoSaveAsLecture, setAutoSaveAsLecture] = useState(true);
  const [targetChapterIds, setTargetChapterIds] = useState<Record<string, string>>({});
  const [isStartingLive, setIsStartingLive] = useState(false);
  const [isFetchingMeta, setIsFetchingMeta] = useState(false);
  const [detectedBroadcastState, setDetectedBroadcastState] = useState<'live' | 'upcoming' | 'none'>('none');
  const [isPlaylistPickerOpen, setIsPlaylistPickerOpen] = useState(false);
  const [inlinePreviewLiveId, setInlinePreviewLiveId] = useState<string | null>(null);
  const [resolvedThumbYtIds, setResolvedThumbYtIds] = useState<Record<string, string>>({});
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const resolveAll = async () => {
      const next: Record<string, string> = {};
      for (const lc of liveClasses) {
        if (!lc.encryptedVideoId) continue;
        const decrypted = await decryptLiveVideoPayload(lc.encryptedVideoId).catch(() => '');
        const ytId = extractYouTubeId(decrypted) || deobfuscateVideoKey(lc.encryptedVideoId);
        if (ytId) next[lc.id] = ytId;
      }
      if (!cancelled) {
        setResolvedThumbYtIds(next);
      }
    };
    if (liveClasses.length > 0) {
      void resolveAll();
    } else {
      setResolvedThumbYtIds({});
    }
    return () => {
      cancelled = true;
    };
  }, [liveClasses]);

  useEffect(() => {
    if (liveTargetBatchIds.length === 0 && batches.length > 0) {
      setLiveTargetBatchIds([batches[0].id]);
    }
  }, [batches, liveTargetBatchIds.length]);

  useEffect(() => {
    if (statusBanner?.type === 'error' && statusBanner.text.includes('Live server unreachable') && liveClasses.length > 0) {
      setStatusBanner(null);
    }
  }, [liveClasses.length, statusBanner]);

  const applyDetectedLiveVideo = async (
    rawUrl: string,
    ytIdInput?: string | null,
    overrideTitle?: string,
    overrideChannel?: string,
    overrideState?: 'live' | 'upcoming' | 'none'
  ) => {
    setLiveUrlInput(rawUrl);
    const ytId = ytIdInput ?? extractYouTubeId(rawUrl);
    setDetectedLiveYtId(ytId);
    if (!ytId) {
      setDetectedBroadcastState('none');
      return;
    }
    setIsComposerExpanded(true);
    if (overrideTitle) {
      setLiveTitleInput((prev) => (!prev.trim() ? overrideTitle : prev));
    }
    if (overrideChannel && overrideChannel.trim()) {
      setLiveInstructorInput(overrideChannel.trim());
    }
    if (overrideState) {
      setDetectedBroadcastState(overrideState);
    }
    setIsFetchingMeta(true);
    const meta = await fetchVideoMetadata(ytId).catch(() => null);
    setIsFetchingMeta(false);
    if (meta) {
      if (meta.isAutoDetected && meta.title && !overrideTitle) {
        setLiveTitleInput((prev) => (!prev.trim() ? meta.title : prev));
      }
      if (meta.author) {
        setLiveInstructorInput((prev) => (prev === 'Elevate Labs Faculty' ? meta.author! : prev));
      }
      if (meta.liveBroadcastContent && !overrideState) {
        setDetectedBroadcastState(meta.liveBroadcastContent);
      }
    }
  };

  // Catch shared YouTube Studio links from Android Share Sheet / PWA & restore any saved draft
  useEffect(() => {
    const draft = getPendingStudioDraft();
    if (draft?.mode === 'live') {
      setIsComposerExpanded(true);
      if (draft.title && !liveTitleInput) setLiveTitleInput(draft.title);
      if (draft.batchId) {
        setLiveTargetBatchIds((prev) => (prev.includes(draft.batchId!) ? prev : [draft.batchId!, ...prev]));
      }
      clearPendingStudioDraft();
    }

    const pendingShare = consumePendingSharedYouTubePayload();
    if (pendingShare) {
      void applyDetectedLiveVideo(pendingShare.url, pendingShare.videoId, pendingShare.subject);
    }

    const onShareEvent = (e: Event) => {
      const detail = (e as CustomEvent<SharedYouTubePayload>).detail;
      if (detail?.url) {
        void applyDetectedLiveVideo(detail.url, detail.videoId, detail.subject);
      }
    };
    window.addEventListener(ELEVATE_YT_SHARE_EVENT, onShareEvent);
    return () => window.removeEventListener(ELEVATE_YT_SHARE_EVENT, onShareEvent);
  }, []);

  const handleToggleLiveBatch = (batchId: string) => {
    setLiveTargetBatchIds((prev) =>
      prev.includes(batchId) ? prev.filter((id) => id !== batchId) : [...prev, batchId]
    );
  };

  const handleClearPreview = () => {
    setLiveUrlInput('');
    setDetectedLiveYtId(null);
    setDetectedBroadcastState('none');
  };

  const handleStartLiveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusBanner(null);

    if (!detectedLiveYtId) {
      setStatusBanner({ type: 'error', text: 'Please enter a valid YouTube Unlisted Live Stream URL or Video ID.' });
      return;
    }
    if (!liveTitleInput.trim()) {
      setStatusBanner({ type: 'error', text: 'Please enter a live class title.' });
      return;
    }
    if (liveTargetBatchIds.length === 0) {
      setStatusBanner({ type: 'error', text: 'Please select at least one target batch.' });
      return;
    }

    setIsStartingLive(true);
    const res = await startLiveClass({
      title: liveTitleInput.trim(),
      description: liveDescInput.trim(),
      youtubeUrl: liveUrlInput.trim(),
      batchIds: liveTargetBatchIds,
      instructorName: liveInstructorInput.trim() || 'Elevate Labs Faculty',
      autoSaveAsLecture,
      targetChapterIds: autoSaveAsLecture ? targetChapterIds : undefined,
    });
    setIsStartingLive(false);

    if (res.success && res.liveClass) {
      const msg = `Live Class "${res.liveClass.title}" started for ${liveTargetBatchIds.length} batch(es).`;
      setStatusBanner({ type: 'success', text: msg });
      showSecurityToast(msg);
      setLiveUrlInput('');
      setDetectedLiveYtId(null);
      setDetectedBroadcastState('none');
      setLiveTitleInput('');
      setLiveDescInput('');
      setTargetChapterIds({});
      setIsComposerExpanded(false);
    } else {
      const errMsg = res.error || 'Could not start live class';
      setStatusBanner({ type: 'error', text: errMsg });
      showSecurityToast(errMsg);
    }
  };

  return (
    <div className="w-full min-h-[100dvh] md:min-h-0 bg-white dark:bg-[#0b0c10] text-[#1f1f1f] dark:text-[#e3e3e3] pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] md:pb-8">
      {/* Formal Plain-White Sticky Top Bar (Arrow Back + Title + Start Live Trigger) */}
      <header className="sticky top-0 z-30 md:static bg-white/95 dark:bg-[#0b0c10]/95 backdrop-blur-md px-3.5 sm:px-5 md:px-0 py-3 md:pb-5 flex items-center justify-between gap-3 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.65rem)] md:pt-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Go back"
              title="Back"
              className="p-1.5 -ml-1.5 rounded-full bg-transparent hover:bg-[#f0f4f9] dark:hover:bg-[#1e2028] text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center justify-center border-none outline-none focus:outline-none cursor-pointer active:scale-95 transition shrink-0"
            >
              <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3] truncate leading-tight">
              Live Classes
            </h1>
            <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate hidden sm:block">
              Formal Live Broadcasts &amp; Synced Classroom Chat
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {liveClasses.length > 0 && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[11px] font-extrabold">
              <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" />
              <span>{liveClasses.length} Live</span>
            </span>
          )}
        </div>
      </header>

      <div className="px-3.5 sm:px-5 md:px-0 space-y-6">
        {/* Compact Expandable Go-Live Bar (Shows Go Live · YouTube · Unlisted cleanly when collapsed; expands details + batch selector on tap) */}
        <section className="rounded-3xl bg-[#f8fafd] dark:bg-[#16181f] overflow-hidden transition-all">
          <div className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setIsComposerExpanded((prev) => !prev)}
              className="flex-1 min-w-0 flex items-center justify-between gap-3 text-left bg-transparent border-none outline-none focus:outline-none cursor-pointer p-0"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <Radio className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs sm:text-sm font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">
                      Go Live
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white dark:bg-[#1e2028] text-[10px] font-bold text-red-600 dark:text-red-400">
                      YouTube
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white dark:bg-[#1e2028] text-[10px] font-bold text-amber-600 dark:text-amber-300">
                      Unlisted
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                    {isComposerExpanded
                      ? 'Connect YouTube Studio, pick your stream & choose batches'
                      : 'Expand to connect YouTube Studio, pick a live stream & select batches'}
                  </p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-bold shrink-0 transition ${
                  isComposerExpanded
                    ? 'bg-white dark:bg-[#1e2028] text-[#1f1f1f] dark:text-[#e3e3e3]'
                    : 'bg-red-600 text-white shadow-xs'
                }`}
              >
                <span>{isComposerExpanded ? 'Minimize' : 'Start Live Now'}</span>
                {isComposerExpanded ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </span>
            </button>
          </div>

          {isComposerExpanded && (
            <div className="px-4 sm:px-5 pb-5 pt-1 space-y-5">
              {/* Step 1: Stream Source */}
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-[#0b57d0]/12 dark:bg-[#a8c7fa]/15 text-[#0b57d0] dark:text-[#a8c7fa] text-[10px] font-extrabold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
                    Stream Source
                  </span>
                </div>
                <YouTubeStudioLaunchpadStrip
                  mode="live"
                  titleToCopy={liveTitleInput}
                  batchId={liveTargetBatchIds[0]}
                  onDetectedUrl={(detectedUrl, videoId) => {
                    void applyDetectedLiveVideo(detectedUrl, videoId);
                  }}
                  onOpenPlaylistSync={() => setIsPlaylistPickerOpen(true)}
                />
              </div>

              <form onSubmit={handleStartLiveClass} className="space-y-5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-300">
                      Or Paste YouTube Unlisted Live Stream URL / Video ID
                    </label>
                    <div className="flex items-center gap-1.5">
                      {detectedBroadcastState === 'live' && (
                        <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold">
                          LIVE ON YT
                        </span>
                      )}
                      {detectedBroadcastState === 'upcoming' && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                          SCHEDULED
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="relative">
                    <input
                      type="text"
                      value={liveUrlInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        void applyDetectedLiveVideo(val);
                      }}
                      placeholder="https://www.youtube.com/live/... or watch?v=..."
                      className="w-full pl-3.5 pr-10 py-2.5 bg-white dark:bg-[#1e2028] rounded-2xl text-xs text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-slate-400 border-none outline-none focus:outline-none font-mono"
                    />
                    {detectedLiveYtId && (
                      <div className="absolute inset-y-0 right-0 pr-3 flex items-center text-emerald-500">
                        {isFetchingMeta ? (
                          <span className="text-[10px] font-bold text-slate-400">...</span>
                        ) : (
                          <Check className="w-4 h-4" />
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Step 2: Class Details */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-[#0b57d0]/12 dark:bg-[#a8c7fa]/15 text-[#0b57d0] dark:text-[#a8c7fa] text-[10px] font-extrabold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
                      Class Details
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-1.5">
                      Live Class Title
                    </label>
                    <input
                      type="text"
                      value={liveTitleInput}
                      onChange={(e) => setLiveTitleInput(e.target.value)}
                      placeholder="e.g. Physics Live Doubt & Revision"
                      className="w-full px-3.5 py-2.5 bg-white dark:bg-[#1e2028] rounded-2xl text-xs text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-slate-400 border-none outline-none focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-1.5">
                      Instructor Name
                    </label>
                    <input
                      type="text"
                      value={liveInstructorInput}
                      onChange={(e) => setLiveInstructorInput(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white dark:bg-[#1e2028] rounded-2xl text-xs text-[#1f1f1f] dark:text-[#e3e3e3] border-none outline-none focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-1.5">
                    Session Description (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={liveDescInput}
                    onChange={(e) => setLiveDescInput(e.target.value)}
                    placeholder="Topics covered in this live class..."
                    className="w-full px-3.5 py-2.5 bg-white dark:bg-[#1e2028] rounded-2xl text-xs text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-slate-400 border-none outline-none focus:outline-none"
                  />
                </div>

                </div>

                {/* Step 3: Batch Access & Recording */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-[#0b57d0]/12 dark:bg-[#a8c7fa]/15 text-[#0b57d0] dark:text-[#a8c7fa] text-[10px] font-extrabold flex items-center justify-center shrink-0">
                      3
                    </span>
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
                      Batch Access & Auto-Save Recording
                    </span>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-700 dark:text-zinc-300 block mb-2">
                      Select Target Batches (Only enrolled students can join)
                    </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto">
                    {batches.map((b) => {
                      const checked = liveTargetBatchIds.includes(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => handleToggleLiveBatch(b.id)}
                          className={`px-3.5 py-2.5 rounded-2xl text-left text-xs font-bold flex items-center justify-between transition border-none outline-none focus:outline-none cursor-pointer ${
                            checked
                              ? 'bg-[#d3e3fd] text-[#0b57d0] dark:bg-[#0842a0]/45 dark:text-[#a8c7fa]'
                              : 'bg-white dark:bg-[#1e2028] text-slate-600 dark:text-zinc-300 hover:bg-[#f0f4f9] dark:hover:bg-[#252833]'
                          }`}
                        >
                          <span className="truncate pr-2">{b.title}</span>
                          {checked ? (
                            <CheckSquare className="w-4 h-4 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 shrink-0 opacity-45" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Auto-Save as Recorded Lecture Option */}
                <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1e2028] space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setAutoSaveAsLecture((prev) => !prev)}
                    className="w-full flex items-center justify-between gap-2 text-left border-none outline-none focus:outline-none cursor-pointer bg-transparent p-0"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                        Auto-save as Lecture when Live Ends
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Adds this recording to the chosen batch folder automatically on End Stream.
                      </div>
                    </div>
                    {autoSaveAsLecture ? (
                      <CheckSquare className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {autoSaveAsLecture && liveTargetBatchIds.length > 0 && (
                    <div className="space-y-2 pt-1.5">
                      {liveTargetBatchIds.map((bId) => {
                        const batchObj = batches.find((b) => b.id === bId);
                        const batchFolders = chapters.filter((c) => c.batchId === bId);
                        return (
                          <div key={bId} className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
                            <span className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300 truncate sm:w-1/3">
                              {batchObj?.title || bId}
                            </span>
                            <select
                              value={targetChapterIds[bId] || ''}
                              onChange={(e) =>
                                setTargetChapterIds((prev) => ({ ...prev, [bId]: e.target.value }))
                              }
                              className="flex-1 px-3 py-1.5 rounded-xl bg-[#f0f4f9] dark:bg-[#16181f] text-xs text-[#1f1f1f] dark:text-[#e3e3e3] border-none outline-none focus:outline-none cursor-pointer"
                            >
                              <option value="">Auto: Recorded Live Classes folder</option>
                              {batchFolders.map((ch) => (
                                <option key={ch.id} value={ch.id}>
                                  {ch.title}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsComposerExpanded(false)}
                    className="px-4 py-2.5 rounded-full bg-white dark:bg-[#1e2028] text-slate-600 dark:text-zinc-300 text-xs font-bold border-none outline-none focus:outline-none cursor-pointer"
                  >
                    Minimize
                  </button>
                  <button
                    type="submit"
                    disabled={!detectedLiveYtId || isStartingLive}
                    className="px-6 py-2.5 rounded-full bg-red-600 hover:bg-red-700 text-white font-bold text-xs disabled:opacity-45 inline-flex items-center justify-center gap-2 shadow-xs border-none outline-none focus:outline-none cursor-pointer transition active:scale-[0.98]"
                  >
                    <Radio className="w-4 h-4 animate-pulse" />
                    <span>{isStartingLive ? 'Starting Stream...' : 'Go Live Now'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </section>

        {statusBanner && (
          <div
            className={`px-4 py-3 rounded-2xl text-xs font-semibold flex items-center justify-between gap-3 ${
              statusBanner.type === 'success'
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'bg-red-500/12 text-red-700 dark:text-red-300'
            }`}
          >
            <span>{statusBanner.text}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              aria-label="Dismiss message"
              className="w-6 h-6 rounded-full bg-transparent hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center border-none outline-none focus:outline-none cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Cloaked Live Preview: ONLY rendered when a valid YouTube link/ID is pasted or selected */}
        {detectedLiveYtId && (
          <section className="rounded-3xl bg-[#f8fafd] dark:bg-[#16181f] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-red-500 shrink-0" />
                <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-red-600 dark:text-red-400">
                  Cloaked Live Preview
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[10px] font-bold">
                  No Share UI
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearPreview}
                className="px-3 py-1 rounded-full bg-white dark:bg-[#1e2028] text-slate-600 dark:text-zinc-300 hover:text-red-600 text-[11px] font-bold inline-flex items-center gap-1 border-none outline-none focus:outline-none cursor-pointer transition"
              >
                <X className="w-3 h-3" />
                <span>Clear Preview</span>
              </button>
            </div>

            <div className="max-w-3xl">
              <CloakedVideoPlayer
                encryptedVideoId={obfuscateVideoKey(detectedLiveYtId)}
                title={liveTitleInput || 'Live Class Preview'}
                user={{ ...user, role: 'admin' }}
                isGuestAllowed={true}
                isLive={true}
                autoPlay={true}
              />
            </div>
          </section>
        )}

        {/* Running Live Streams (Now-Playing Formal Cards directly below Cloaked Preview on both Mobile & Desktop) */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
              <h2 className="text-sm sm:text-base font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">
                Live Streams Running ({liveClasses.length})
              </h2>
            </div>
            {liveClasses.length > 0 && (
              <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                Active across your batches
              </span>
            )}
          </div>

          {liveClasses.length === 0 ? (
            <div className="rounded-3xl bg-[#f8fafd] dark:bg-[#16181f] py-12 px-5 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-full bg-white dark:bg-[#1e2028] text-red-500 mx-auto flex items-center justify-center shadow-xs">
                <Radio className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <p className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                  No live streams playing right now
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Tap <strong>Start Live Now</strong> above to connect YouTube Studio, pick an unlisted stream, and select batches.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {liveClasses.map((lc) => {
                const decryptedYtId =
                  resolvedThumbYtIds[lc.id] ||
                  (!lc.encryptedVideoId?.trim().startsWith('enc_v2:')
                    ? deobfuscateVideoKey(lc.encryptedVideoId)
                    : '');
                const resolvedThumbUrl = decryptedYtId
                  ? `https://i.ytimg.com/vi/${decryptedYtId}/hqdefault.jpg`
                  : getLectureThumbnailUrl({
                      encryptedVideoId: lc.encryptedVideoId,
                      thumbnailUrl: lc.thumbnailUrl,
                    });
                const isInlinePlaying = inlinePreviewLiveId === lc.id;
                const linkedBatches = batches.filter((b) => lc.batchIds?.includes(b.id));

                return (
                  <article
                    key={lc.id}
                    className="rounded-3xl bg-[#f8fafd] dark:bg-[#16181f] overflow-hidden flex flex-col"
                  >
                    {/* 16:9 Playing Stage (Clicking thumbnail/Play starts inline playback right inside this card) */}
                    {isInlinePlaying ? (
                      <div className="w-full bg-black">
                        <CloakedVideoPlayer
                          encryptedVideoId={lc.encryptedVideoId}
                          title={lc.title}
                          user={{ ...user, role: 'admin' }}
                          isGuestAllowed={true}
                          isLive={true}
                          autoPlay={true}
                        />
                      </div>
                    ) : (
                      <div
                        onClick={() => setInlinePreviewLiveId(lc.id)}
                        className="relative w-full aspect-video bg-slate-900 overflow-hidden cursor-pointer group"
                        role="button"
                        tabIndex={0}
                        aria-label={`Play ${lc.title} preview inline`}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setInlinePreviewLiveId(lc.id);
                          }
                        }}
                      >
                        {resolvedThumbUrl && (
                          <img
                            src={resolvedThumbUrl}
                            alt={lc.title}
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (img.src.includes('hqdefault.jpg')) {
                                img.src = img.src.replace('hqdefault.jpg', 'mqdefault.jpg');
                              } else if (
                                decryptedYtId &&
                                !img.src.includes('i.ytimg.com')
                              ) {
                                img.src = `https://i.ytimg.com/vi/${decryptedYtId}/mqdefault.jpg`;
                              }
                            }}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-black/25" />

                        {/* Top-left Live Playing Indicator */}
                        <div className="absolute top-3 left-3 flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wider shadow-xs">
                            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                            <span>LIVE PLAYING</span>
                          </span>
                        </div>

                        {/* Center Play CTA Overlay */}
                        <div className="absolute inset-0 flex items-center justify-center">
                          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-white/90 text-[#1f1f1f] flex items-center justify-center shadow-lg group-hover:scale-105 transition">
                            <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" />
                          </div>
                        </div>

                        {/* Bottom Metadata Strip inside Player Frame */}
                        <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2 text-white">
                          <span className="text-[11px] font-bold truncate bg-black/55 backdrop-blur-xs px-2.5 py-1 rounded-full">
                            {lc.instructorName || 'Live Faculty'}
                          </span>
                          <span className="text-[10px] font-semibold bg-black/55 backdrop-blur-xs px-2.5 py-1 rounded-full inline-flex items-center gap-1 shrink-0">
                            <Clock className="w-3 h-3" />
                            <span>{formatStartedTime(lc.startedAt)}</span>
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Playing Stream Details & Actions */}
                    <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-2">
                        <h3 className="text-sm sm:text-base font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3] leading-snug line-clamp-2">
                          {lc.title}
                        </h3>

                        {linkedBatches.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            {linkedBatches.map((b) => (
                              <span
                                key={b.id}
                                className="px-2.5 py-0.5 rounded-full bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/15 text-[#0b57d0] dark:text-[#a8c7fa] text-[10px] font-bold"
                              >
                                {b.title}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 pt-1 flex-nowrap min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveLiveClassId(lc.id);
                            onOpenLiveRoom?.(lc.id);
                          }}
                          aria-label="Open Live Room"
                          className="flex-1 min-w-0 h-8 sm:h-9 px-2.5 sm:px-4 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] text-white text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap border-none outline-none focus:outline-none cursor-pointer transition active:scale-[0.98]"
                        >
                          <Maximize2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                          <span className="sm:hidden truncate">Live Room</span>
                          <span className="hidden sm:inline truncate">Open Live Room</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setInlinePreviewLiveId((prev) => (prev === lc.id ? null : lc.id))
                          }
                          aria-label={isInlinePlaying ? 'Close Inline Player' : 'Play Live Class Here'}
                          className={`shrink-0 h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap border-none outline-none focus:outline-none cursor-pointer transition active:scale-[0.98] ${
                            isInlinePlaying
                              ? 'bg-[#d3e3fd] text-[#0b57d0] dark:bg-[#0842a0]/45 dark:text-[#a8c7fa]'
                              : 'bg-white dark:bg-[#1e2028] text-slate-700 dark:text-zinc-200 hover:bg-[#e5e9f0] dark:hover:bg-[#252833]'
                          }`}
                        >
                          <Eye className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                          <span className="sm:hidden">{isInlinePlaying ? 'Close' : 'Play Here'}</span>
                          <span className="hidden sm:inline">{isInlinePlaying ? 'Close Player' : 'Play Here'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => stopLiveClass(lc.id)}
                          aria-label="End Live Stream"
                          className="shrink-0 h-8 sm:h-9 px-2.5 sm:px-3.5 rounded-full bg-red-500/12 hover:bg-red-500/20 text-red-600 dark:text-red-400 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap border-none outline-none focus:outline-none cursor-pointer transition active:scale-95"
                        >
                          <Power className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                          <span>End Stream</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <YouTubePlaylistImportModal
        isOpen={isPlaylistPickerOpen}
        onClose={() => setIsPlaylistPickerOpen(false)}
        mode="live"
        onSelectSingle={(item) => {
          void applyDetectedLiveVideo(
            `https://www.youtube.com/watch?v=${item.videoId}`,
            item.videoId,
            item.title,
            item.channelTitle,
            item.liveBroadcastContent
          );
        }}
      />
    </div>
  );
};
