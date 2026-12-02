import { secureStorage } from '../lib/secureStorage';
import { getActiveAppInstituteIdOrPrimary } from '../lib/masterWorkspace';
import { extractYouTubeVideoId } from './videoMetadataService';
import type { CfYouTubePlaylistItem } from '../lib/cloudflareApiClient';

export const ELEVATE_YT_SHARE_EVENT = 'elevate-shared-youtube-url';
const PENDING_SHARE_STORAGE_KEY = 'elevate_pending_yt_share_v1';
const PENDING_DRAFT_STORAGE_KEY = 'elevate_pending_studio_draft_v1';

export interface YouTubeStudioProfile {
  channelId: string;
  channelTitle?: string;
  livePlaylistUrl: string;
  vodPlaylistUrl: string;
  apiKey?: string;
  updatedAt?: string;
}

export interface SharedYouTubePayload {
  url: string;
  videoId: string;
  subject?: string;
  receivedAt: number;
}

export interface PendingStudioDraft {
  mode: 'live' | 'lecture';
  batchId?: string;
  chapterId?: string;
  title?: string;
  createdAt: number;
}

function getProfileStorageKey(): string {
  const inst = getActiveAppInstituteIdOrPrimary() || 'elevate';
  return `elevate_yt_studio_profile_${inst}`;
}

export function getYouTubeStudioProfile(): YouTubeStudioProfile {
  try {
    const raw = secureStorage.getItem(getProfileStorageKey()) || localStorage.getItem(getProfileStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<YouTubeStudioProfile>;
      return {
        channelId: String(parsed.channelId || '').trim(),
        channelTitle: parsed.channelTitle ? String(parsed.channelTitle).trim() : '',
        livePlaylistUrl: String(parsed.livePlaylistUrl || '').trim(),
        vodPlaylistUrl: String(parsed.vodPlaylistUrl || '').trim(),
        apiKey: parsed.apiKey ? String(parsed.apiKey).trim() : '',
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {}
  return {
    channelId: '',
    channelTitle: '',
    livePlaylistUrl: '',
    vodPlaylistUrl: '',
    apiKey: '',
  };
}

export function saveYouTubeStudioProfile(profile: Partial<YouTubeStudioProfile>): YouTubeStudioProfile {
  const existing = getYouTubeStudioProfile();
  const next: YouTubeStudioProfile = {
    channelId: profile.channelId !== undefined ? extractChannelId(profile.channelId) : existing.channelId,
    channelTitle: profile.channelTitle !== undefined ? String(profile.channelTitle).trim() : existing.channelTitle,
    livePlaylistUrl: profile.livePlaylistUrl !== undefined ? String(profile.livePlaylistUrl).trim() : existing.livePlaylistUrl,
    vodPlaylistUrl: profile.vodPlaylistUrl !== undefined ? String(profile.vodPlaylistUrl).trim() : existing.vodPlaylistUrl,
    apiKey: profile.apiKey !== undefined ? String(profile.apiKey).trim() : existing.apiKey,
    updatedAt: new Date().toISOString(),
  };
  try {
    const serialized = JSON.stringify(next);
    secureStorage.setItem(getProfileStorageKey(), serialized);
    localStorage.setItem(getProfileStorageKey(), serialized);
  } catch {}
  return next;
}

export function extractChannelId(input: string): string {
  const trimmed = String(input || '').trim();
  if (!trimmed) return '';
  const ucMatch = trimmed.match(/(UC[a-zA-Z0-9_-]{20,28})/);
  if (ucMatch?.[1]) return ucMatch[1];
  return trimmed;
}

export function extractYouTubePlaylistId(input: string): string | null {
  const trimmed = String(input || '').trim();
  if (!trimmed) return null;
  if (/^(PL|UU|FL|RD|OL)[a-zA-Z0-9_-]{10,64}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/[?&]list=([a-zA-Z0-9_-]{10,64})/);
  return match && match[1] ? match[1] : null;
}

export function getStudioGoLiveUrl(channelId?: string): string {
  const clean = extractChannelId(channelId || '');
  if (clean.startsWith('UC') && clean.length >= 22) {
    return `https://studio.youtube.com/channel/${encodeURIComponent(clean)}/livestreaming`;
  }
  return 'https://studio.youtube.com';
}

export function getStudioUploadUrl(channelId?: string): string {
  const clean = extractChannelId(channelId || '');
  if (clean.startsWith('UC') && clean.length >= 22) {
    return `https://studio.youtube.com/channel/${encodeURIComponent(clean)}/videos/upload?d=ud`;
  }
  return 'https://studio.youtube.com';
}

export async function copyTextBestEffort(text: string): Promise<boolean> {
  if (!text.trim() || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text.trim());
    return true;
  } catch {
    return false;
  }
}

export async function openYouTubeStudio(options: {
  mode: 'live' | 'upload';
  channelId?: string;
  titleToCopy?: string;
  batchId?: string;
  chapterId?: string;
}): Promise<{ openedUrl: string; copiedTitle: boolean }> {
  const profile = getYouTubeStudioProfile();
  const targetChannelId = options.channelId || profile.channelId;
  const targetUrl =
    options.mode === 'live'
      ? getStudioGoLiveUrl(targetChannelId)
      : getStudioUploadUrl(targetChannelId);

  savePendingStudioDraft({
    mode: options.mode === 'live' ? 'live' : 'lecture',
    batchId: options.batchId,
    chapterId: options.chapterId,
    title: options.titleToCopy,
    createdAt: Date.now(),
  });

  const copiedTitle = options.titleToCopy ? await copyTextBestEffort(options.titleToCopy) : false;

  if (typeof window !== 'undefined') {
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  }
  return { openedUrl: targetUrl, copiedTitle };
}

export async function readClipboardYouTubeLink(): Promise<{ url: string; videoId: string } | null> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return null;
  try {
    const raw = (await navigator.clipboard.readText()) || '';
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const videoId = extractYouTubeVideoId(trimmed);
    if (!videoId) return null;
    const urlMatch = trimmed.match(/https?:\/\/[^\s]+/i);
    return {
      url: urlMatch ? urlMatch[0] : `https://www.youtube.com/watch?v=${videoId}`,
      videoId,
    };
  } catch {
    return null;
  }
}

export function savePendingStudioDraft(draft: PendingStudioDraft): void {
  try {
    sessionStorage.setItem(PENDING_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {}
}

export function getPendingStudioDraft(): PendingStudioDraft | null {
  try {
    const raw = sessionStorage.getItem(PENDING_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingStudioDraft;
    if (!parsed || Date.now() - Number(parsed.createdAt || 0) > 30 * 60 * 1000) {
      sessionStorage.removeItem(PENDING_DRAFT_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingStudioDraft(): void {
  try {
    sessionStorage.removeItem(PENDING_DRAFT_STORAGE_KEY);
  } catch {}
}

export function extractYouTubeUrlFromShareText(text: string): { url: string; videoId: string } | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const urlMatch = raw.match(/https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be|studio\.youtube\.com)\/[^\s]+/i);
  const candidate = urlMatch ? urlMatch[0] : raw;
  const videoId = extractYouTubeVideoId(candidate);
  if (!videoId) return null;
  return {
    url: urlMatch ? urlMatch[0] : `https://www.youtube.com/watch?v=${videoId}`,
    videoId,
  };
}

export function dispatchSharedYouTubePayload(rawText: string, subject?: string): SharedYouTubePayload | null {
  const parsed = extractYouTubeUrlFromShareText(rawText);
  if (!parsed) return null;
  const payload: SharedYouTubePayload = {
    url: parsed.url,
    videoId: parsed.videoId,
    subject: subject ? String(subject).trim() : undefined,
    receivedAt: Date.now(),
  };
  try {
    sessionStorage.setItem(PENDING_SHARE_STORAGE_KEY, JSON.stringify(payload));
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ELEVATE_YT_SHARE_EVENT, { detail: payload }));
  }
  return payload;
}

export function consumePendingSharedYouTubePayload(): SharedYouTubePayload | null {
  try {
    const raw = sessionStorage.getItem(PENDING_SHARE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SharedYouTubePayload;
    if (!parsed?.videoId) return null;
    if (Date.now() - Number(parsed.receivedAt || 0) > 10 * 60 * 1000) {
      sessionStorage.removeItem(PENDING_SHARE_STORAGE_KEY);
      return null;
    }
    sessionStorage.removeItem(PENDING_SHARE_STORAGE_KEY);
    return parsed;
  } catch {
    return null;
  }
}

export interface YouTubeChannelProfile {
  channelId: string;
  title: string;
  customUrl?: string;
  thumbnailUrl?: string;
  uploadsPlaylistId?: string;
  subscriberCount?: string;
}

export interface YouTubePlaylistSummary {
  playlistId: string;
  title: string;
  privacyStatus: 'public' | 'unlisted' | 'private';
  itemCount: number;
  thumbnailUrl?: string;
  channelTitle?: string;
  isUploads?: boolean;
}

export interface YouTubeStudioVideoItem extends CfYouTubePlaylistItem {
  privacyStatus?: 'public' | 'unlisted' | 'private';
  lifeCycleStatus?: string;
}

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!match) return 0;
  return Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
}

async function ytOAuthGetJson<T = any>(
  url: string,
  accessToken: string
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: json?.error?.message || `YouTube API returned ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data: json as T };
  } catch (err: any) {
    return { ok: false, status: 0, error: err?.message || 'Network error calling YouTube API.' };
  }
}

export async function fetchMyYouTubeChannels(
  accessToken: string
): Promise<{ ok: boolean; status: number; channels: YouTubeChannelProfile[]; error?: string }> {
  const res = await ytOAuthGetJson<{ items?: any[] }>(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&mine=true&maxResults=25',
    accessToken
  );
  if (!res.ok) return { ok: false, status: res.status, channels: [], error: res.error };

  const channels: YouTubeChannelProfile[] = (res.data?.items || []).map((ch) => ({
    channelId: String(ch?.id || ''),
    title: String(ch?.snippet?.title || 'YouTube Channel'),
    customUrl: ch?.snippet?.customUrl ? String(ch.snippet.customUrl) : undefined,
    thumbnailUrl: String(ch?.snippet?.thumbnails?.default?.url || ch?.snippet?.thumbnails?.medium?.url || ''),
    uploadsPlaylistId: String(ch?.contentDetails?.relatedPlaylists?.uploads || ''),
    subscriberCount: ch?.statistics?.subscriberCount ? String(ch.statistics.subscriberCount) : undefined,
  }));

  if (channels[0]?.channelId) {
    saveYouTubeStudioProfile({
      channelId: channels[0].channelId,
      channelTitle: channels[0].title,
    });
  }
  return { ok: true, status: 200, channels };
}

export async function fetchMyYouTubePlaylists(
  accessToken: string,
  uploadsPlaylistId?: string,
  channelTitle?: string
): Promise<{ ok: boolean; status: number; playlists: YouTubePlaylistSummary[]; error?: string }> {
  const res = await ytOAuthGetJson<{ items?: any[] }>(
    'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails,status&mine=true&maxResults=50',
    accessToken
  );
  if (!res.ok) return { ok: false, status: res.status, playlists: [], error: res.error };

  const list: YouTubePlaylistSummary[] = [];
  if (uploadsPlaylistId) {
    list.push({
      playlistId: uploadsPlaylistId,
      title: 'Recent Channel Uploads (All Videos)',
      privacyStatus: 'unlisted',
      itemCount: 0,
      channelTitle: channelTitle || '',
      isUploads: true,
    });
  }
  for (const pl of res.data?.items || []) {
    const pid = String(pl?.id || '');
    if (!pid) continue;
    const privRaw = String(pl?.status?.privacyStatus || 'public').toLowerCase();
    const privacyStatus: 'public' | 'unlisted' | 'private' =
      privRaw === 'unlisted' || privRaw === 'private' ? privRaw : 'public';
    list.push({
      playlistId: pid,
      title: String(pl?.snippet?.title || 'Untitled Playlist'),
      privacyStatus,
      itemCount: Number(pl?.contentDetails?.itemCount || 0),
      thumbnailUrl: String(pl?.snippet?.thumbnails?.medium?.url || pl?.snippet?.thumbnails?.default?.url || ''),
      channelTitle: String(pl?.snippet?.channelTitle || channelTitle || ''),
    });
  }
  return { ok: true, status: 200, playlists: list };
}

export async function fetchYouTubePlaylistVideosOAuth(
  accessToken: string,
  playlistId: string,
  pageToken?: string
): Promise<{
  ok: boolean;
  status: number;
  items: YouTubeStudioVideoItem[];
  nextPageToken?: string | null;
  error?: string;
}> {
  const plUrl =
    `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails,status` +
    `&playlistId=${encodeURIComponent(playlistId)}&maxResults=50` +
    (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
  const plRes = await ytOAuthGetJson<{ items?: any[]; nextPageToken?: string }>(plUrl, accessToken);
  if (!plRes.ok) return { ok: false, status: plRes.status, items: [], error: plRes.error };

  const rawItems = Array.isArray(plRes.data?.items) ? plRes.data!.items : [];
  const videoIds = rawItems
    .map((it) => String(it?.contentDetails?.videoId || it?.snippet?.resourceId?.videoId || ''))
    .filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id));

  const detailMap = new Map<string, any>();
  if (videoIds.length > 0) {
    const vRes = await ytOAuthGetJson<{ items?: any[] }>(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,status,liveStreamingDetails&id=${encodeURIComponent(videoIds.slice(0, 50).join(','))}`,
      accessToken
    );
    if (vRes.ok && Array.isArray(vRes.data?.items)) {
      vRes.data!.items.forEach((v) => {
        if (v?.id) detailMap.set(String(v.id), v);
      });
    }
  }

  const items: YouTubeStudioVideoItem[] = rawItems
    .map((it, idx): YouTubeStudioVideoItem | null => {
      const vid = String(it?.contentDetails?.videoId || it?.snippet?.resourceId?.videoId || '');
      if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return null;
      const snip = it?.snippet || {};
      const d = detailMap.get(vid);
      const dSnip = d?.snippet || {};
      const title = String(dSnip.title || snip.title || '');
      if (title === 'Deleted video') return null;
      const bRaw = String(dSnip.liveBroadcastContent || 'none').toLowerCase();
      const liveBroadcastContent: 'live' | 'upcoming' | 'none' =
        bRaw === 'live' || bRaw === 'upcoming' ? bRaw : 'none';
      const privRaw = String(d?.status?.privacyStatus || it?.status?.privacyStatus || 'unlisted').toLowerCase();
      const privacyStatus: 'public' | 'unlisted' | 'private' =
        privRaw === 'public' || privRaw === 'private' ? privRaw : 'unlisted';

      return {
        videoId: vid,
        position: typeof snip.position === 'number' ? snip.position : idx,
        title: title || `Lecture ${idx + 1}`,
        channelTitle: String(dSnip.channelTitle || snip.videoOwnerChannelTitle || snip.channelTitle || ''),
        channelId: String(dSnip.channelId || snip.videoOwnerChannelId || ''),
        durationSeconds: parseIsoDurationSeconds(d?.contentDetails?.duration),
        liveBroadcastContent,
        privacyStatus,
        publishedAt: String(dSnip.publishedAt || it?.contentDetails?.videoPublishedAt || snip.publishedAt || ''),
        scheduledStartTime: d?.liveStreamingDetails?.scheduledStartTime,
        thumbnailUrl: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
      };
    })
    .filter((x): x is YouTubeStudioVideoItem => x !== null);

  return {
    ok: true,
    status: 200,
    items,
    nextPageToken: plRes.data?.nextPageToken || null,
  };
}

export async function fetchMyYouTubeLiveBroadcasts(
  accessToken: string
): Promise<{ ok: boolean; status: number; items: YouTubeStudioVideoItem[]; error?: string }> {
  const res = await ytOAuthGetJson<{ items?: any[] }>(
    'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,contentDetails,status&broadcastStatus=all&maxResults=50',
    accessToken
  );
  if (!res.ok) return { ok: false, status: res.status, items: [], error: res.error };

  const rawItems = Array.isArray(res.data?.items) ? res.data!.items : [];
  const items: YouTubeStudioVideoItem[] = rawItems.map((b, idx) => {
    const vid = String(b?.id || '');
    const snip = b?.snippet || {};
    const statusObj = b?.status || {};
    const life = String(statusObj.lifeCycleStatus || '').toLowerCase();
    const liveBroadcastContent: 'live' | 'upcoming' | 'none' =
      life === 'live' || life === 'livestarting' || life === 'testing'
        ? 'live'
        : life === 'ready' || life === 'created'
          ? 'upcoming'
          : 'none';
    const privRaw = String(statusObj.privacyStatus || 'unlisted').toLowerCase();
    const privacyStatus: 'public' | 'unlisted' | 'private' =
      privRaw === 'public' || privRaw === 'private' ? privRaw : 'unlisted';

    return {
      videoId: vid,
      position: idx,
      title: String(snip.title || 'Live Stream'),
      channelTitle: String(snip.channelTitle || ''),
      channelId: String(snip.channelId || ''),
      durationSeconds: 0,
      liveBroadcastContent,
      privacyStatus,
      lifeCycleStatus: life,
      publishedAt: String(snip.publishedAt || snip.scheduledStartTime || ''),
      scheduledStartTime: snip.scheduledStartTime ? String(snip.scheduledStartTime) : undefined,
      thumbnailUrl: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
    };
  });

  items.sort((a, b) => {
    const rank = (s: string) => (s === 'live' ? 0 : s === 'upcoming' ? 1 : 2);
    return rank(a.liveBroadcastContent) - rank(b.liveBroadcastContent);
  });

  return { ok: true, status: 200, items };
}
