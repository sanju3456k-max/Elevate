const LOCAL_LAN_SERVER = '192.168.1.2:3000';

export function isNativeCapacitorApp(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as any).Capacitor?.isNativePlatform?.())
  );
}

function getConfiguredLiveApiUrl(): string {
  const raw = ((import.meta as any).env?.VITE_LIVE_API_URL || '').trim();
  return raw.replace(/\/+$/, '');
}

export function getLiveApiBaseUrl(): string {
  const configured = getConfiguredLiveApiUrl();
  if (configured) return configured;
  if (isNativeCapacitorApp()) {
    return `http://${LOCAL_LAN_SERVER}`;
  }
  return '';
}

export function getLiveWsUrl(params?: { instituteId?: string; liveClassId?: string }): string {
  const configured = getConfiguredLiveApiUrl();
  let baseWs: string;
  if (configured) {
    baseWs = configured.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/ws';
  } else if (isNativeCapacitorApp()) {
    baseWs = `ws://${LOCAL_LAN_SERVER}/ws`;
  } else {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    baseWs = `${wsProto}//${window.location.host}/ws`;
  }

  if (!params) return baseWs;
  const qs = new URLSearchParams();
  if (params.instituteId) qs.set('instituteId', params.instituteId);
  if (params.liveClassId) qs.set('liveClassId', params.liveClassId);
  const query = qs.toString();
  return query ? `${baseWs}?${query}` : baseWs;
}
