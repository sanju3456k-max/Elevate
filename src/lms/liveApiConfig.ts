export function isNativeCapacitorApp(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as any).Capacitor?.isNativePlatform?.())
  );
}

function getConfiguredLiveApiUrl(): string {
  const env = (import.meta as any).env;
  const raw = (env?.VITE_LIVE_API_URL || '').trim();
  const normalized = raw.replace(/\/+$/, '');
  if (!normalized) return '';
  const isLocalEmulatorLoopback =
    env?.VITE_USE_EMULATORS === 'true' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(normalized);
  // Enforce HTTPS in production & native builds (except explicit local emulator loopback)
  if (!env?.DEV && !isLocalEmulatorLoopback && /^http:\/\//i.test(normalized)) {
    return normalized.replace(/^http:\/\//i, 'https://');
  }
  return normalized;
}

export function getLiveApiBaseUrl(): string {
  const configured = getConfiguredLiveApiUrl();
  if (configured) return configured;
  return '';
}

export function getLiveWsUrl(params?: {
  instituteId?: string;
  liveClassId?: string;
  token?: string;
}): string {
  const configured = getConfiguredLiveApiUrl();
  let baseWs: string;
  if (configured) {
    baseWs = configured.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/ws';
  } else {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    baseWs = `${wsProto}//${window.location.host}/ws`;
  }

  if (!params) return baseWs;
  const qs = new URLSearchParams();
  if (params.instituteId) qs.set('instituteId', params.instituteId);
  if (params.liveClassId) qs.set('liveClassId', params.liveClassId);
  if (params.token) qs.set('token', params.token);
  const query = qs.toString();
  return query ? `${baseWs}?${query}` : baseWs;
}
