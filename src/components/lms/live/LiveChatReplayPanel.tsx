import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Loader2, MessageSquare } from 'lucide-react';
import { auth } from '../../../lib/firebase';
import { getLiveApiBaseUrl } from '../../../lms/liveApiConfig';
import { getActiveAppInstituteIdOrPrimary } from '../../../lib/masterWorkspace';
import type { LiveChatMessage } from '../../../lms/types';

export interface ArchivedLiveChatMessage extends LiveChatMessage {
  offsetSeconds?: number;
}

interface LiveChatReplayPanelProps {
  liveClassId: string;
  currentPlaybackSec: number;
  onSeekSeconds: (seconds: number) => void;
}

const WINDOW_STEP = 150;

function formatOffset(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export const LiveChatReplayPanel: React.FC<LiveChatReplayPanelProps> = ({
  liveClassId,
  currentPlaybackSec,
  onSeekSeconds,
}) => {
  const [messages, setMessages] = useState<ArchivedLiveChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'synced' | 'all'>('synced');
  const [visibleLimit, setVisibleLimit] = useState<number>(WINDOW_STEP);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setErrorMsg(null);
    setVisibleLimit(WINDOW_STEP);

    (async () => {
      try {
        const idToken =
          auth.currentUser && !auth.currentUser.isAnonymous
            ? await auth.currentUser.getIdToken().catch(() => null)
            : null;
        if (!idToken) {
          if (!cancelled) {
            setErrorMsg('Admin sign-in required to view archived live chat.');
            setIsLoading(false);
          }
          return;
        }

        const url = `${getLiveApiBaseUrl()}/api/live/chat-archive?liveClassId=${encodeURIComponent(
          liveClassId
        )}&instituteId=${encodeURIComponent(getActiveAppInstituteIdOrPrimary())}`;

        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error || `Failed to load chat archive (HTTP ${res.status})`);
        }
        const data = (await res.json()) as {
          messages?: ArchivedLiveChatMessage[];
        };
        if (!cancelled) {
          setMessages(Array.isArray(data.messages) ? data.messages : []);
          setIsLoading(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(err?.message || 'Unable to load archived live chat.');
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [liveClassId]);

  const filteredMessages = useMemo(() => {
    if (viewMode === 'all') return messages;
    const cutoff = Math.max(0, Math.floor(currentPlaybackSec));
    return messages.filter((m) => (m.offsetSeconds ?? 0) <= cutoff);
  }, [messages, viewMode, currentPlaybackSec]);

  // Bounded DOM window so 5,000+ message archives never lag older/low-RAM devices
  const hiddenEarlierCount = Math.max(0, filteredMessages.length - visibleLimit);
  const renderedMessages = useMemo(
    () => (hiddenEarlierCount > 0 ? filteredMessages.slice(hiddenEarlierCount) : filteredMessages),
    [filteredMessages, hiddenEarlierCount]
  );

  useEffect(() => {
    if (viewMode !== 'synced' || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [renderedMessages.length, viewMode]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-slate-400 space-y-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#0b57d0] dark:text-[#a8c7fa]" />
        <p className="text-xs font-medium">Loading archived live chat...</p>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="flex flex-col items-center justify-center py-10 px-4 text-center text-slate-500 dark:text-zinc-400 space-y-1.5">
        <MessageSquare className="w-6 h-6 opacity-40" />
        <p className="text-xs font-medium">{errorMsg}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-1 lg:min-h-0 w-full min-w-0">
      {/* Compact Mode Switcher (Synced Replay vs Full Transcript) */}
      <div className="flex items-center justify-between gap-2 px-2 pb-2 shrink-0">
        <div className="inline-flex items-center rounded-full bg-slate-100 dark:bg-white/10 p-0.5">
          <button
            type="button"
            onClick={() => {
              setViewMode('synced');
              setVisibleLimit(WINDOW_STEP);
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border-none cursor-pointer transition ${
              viewMode === 'synced'
                ? 'bg-[#0b57d0] text-white shadow-xs'
                : 'bg-transparent text-slate-600 dark:text-zinc-300'
            }`}
          >
            Live Replay
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('all');
              setVisibleLimit(WINDOW_STEP);
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border-none cursor-pointer transition ${
              viewMode === 'all'
                ? 'bg-[#0b57d0] text-white shadow-xs'
                : 'bg-transparent text-slate-600 dark:text-zinc-300'
            }`}
          >
            All ({messages.length})
          </button>
        </div>

        <span className="text-[10.5px] font-mono text-slate-500 dark:text-zinc-400 flex items-center gap-1">
          <Clock className="w-3 h-3" />
          {formatOffset(currentPlaybackSec)}
        </span>
      </div>

      {/* Chat Messages Feed (Matches LiveClassRoom.tsx styling) */}
      <div
        ref={scrollRef}
        className="space-y-1 lg:flex-1 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain px-1 pb-4 lg:pb-8"
      >
        {messages.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center text-xs text-slate-400 space-y-1.5">
            <MessageSquare className="w-6 h-6 opacity-30" />
            <p>No archived chat messages for this session.</p>
          </div>
        ) : filteredMessages.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center text-center text-xs text-slate-400 space-y-1.5">
            <MessageSquare className="w-6 h-6 opacity-30" />
            <p>No messages yet at {formatOffset(currentPlaybackSec)}.</p>
          </div>
        ) : (
          <>
            {hiddenEarlierCount > 0 && (
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + WINDOW_STEP)}
                className="w-full py-1.5 mb-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15 text-[11px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] border-none cursor-pointer transition"
              >
                Load earlier ({hiddenEarlierCount} more)
              </button>
            )}
            {renderedMessages.map((msg) => {
              const isAdmin = msg.senderRole === 'admin';
              const offsetSec = msg.offsetSeconds ?? 0;
              return (
                <div
                  key={msg.id}
                  className="px-2.5 py-1.5 lg:px-2 lg:py-1 rounded-xl transition hover:bg-black/5 dark:hover:bg-white/5 text-slate-900 dark:text-slate-100"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center space-x-1.5 min-w-0">
                        <span
                          className={`font-bold truncate text-[13px] lg:text-[11.5px] ${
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
                            className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[9px] font-black shrink-0"
                          >
                            G
                          </span>
                        )}
                      </div>
                      <p className="text-[13.5px] lg:text-[12px] leading-snug break-words mt-0.5 lg:mt-0">
                        {msg.message}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSeekSeconds(offsetSec)}
                      title={`Jump to ${formatOffset(offsetSec)}`}
                      className="text-[10.5px] lg:text-[9.5px] text-[#0b57d0] dark:text-[#a8c7fa] hover:underline font-mono font-semibold bg-transparent border-none cursor-pointer shrink-0 pt-0.5"
                    >
                      {formatOffset(offsetSec)}
                    </button>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
};
