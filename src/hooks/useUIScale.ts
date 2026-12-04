import { useState, useCallback, useEffect, useLayoutEffect } from 'react';
import { secureStorage } from '../lib/secureStorage';
import { isNativeAndroid } from '../lib/nativeHardwareBridge';

export type UiScale = 'compact' | 'standard' | 'comfortable' | '85%' | '100%' | '115%' | '130%' | '145%';
export type UiDensity = 'compact' | 'standard' | 'comfortable';

export interface UIScaleConfig {
  appZoom: number;
}

export const LOCAL_STORAGE_UI_DENSITY_KEY = 'elevate_ui_density';
export const LOCAL_STORAGE_UI_SCALE_KEY = 'elevate_ui_scale';

export const DEFAULT_UI_SCALE_CONFIG: UIScaleConfig = {
  appZoom: 100,
};

const ANDROID_APK_SCALE_FACTORS: Record<UiDensity, number> = {
  compact: 0.92,
  standard: 1.0,
  comfortable: 1.08,
};

/**
 * On Mobile Web (<768px), preserve the touch-friendly 1.08 / 1.16 / 1.24 scale factors.
 * On Desktop Web (>=768px), keep native 100% desktop proportions (0.92 / 1.0 / 1.08) so layouts don't look zoomed in.
 */
const WEB_MOBILE_SCALE_FACTORS: Record<UiDensity, number> = {
  compact: 1.08,
  standard: 1.16,
  comfortable: 1.24,
};

const WEB_DESKTOP_SCALE_FACTORS: Record<UiDensity, number> = {
  compact: 0.92,
  standard: 1.0,
  comfortable: 1.08,
};

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function isDesktopWebViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth >= 768;
}

function normalizeDensity(val: string | null | undefined): UiDensity {
  if (!val) return 'standard';
  const lower = String(val).toLowerCase().trim();
  if (lower === 'compact' || lower === '85%') return 'compact';
  if (lower === 'comfortable' || lower === '115%' || lower === '130%' || lower === '145%') return 'comfortable';
  return 'standard';
}

export function getDensityScaleFactor(
  density: UiDensity,
  isNative: boolean = isNativeAndroid(),
  isDesktopWeb: boolean = isDesktopWebViewport()
): number {
  const table = isNative
    ? ANDROID_APK_SCALE_FACTORS
    : isDesktopWeb
      ? WEB_DESKTOP_SCALE_FACTORS
      : WEB_MOBILE_SCALE_FACTORS;
  return table[density] ?? table.standard;
}

export function useUIScale() {
  const [scale, setScaleState] = useState<UiDensity>(() => {
    try {
      if (typeof window === 'undefined') return 'standard';
      const saved = secureStorage.getItem(LOCAL_STORAGE_UI_DENSITY_KEY) || secureStorage.getItem(LOCAL_STORAGE_UI_SCALE_KEY);
      return normalizeDensity(saved);
    } catch {
      return 'standard';
    }
  });

  const [isDesktopWeb, setIsDesktopWeb] = useState<boolean>(() => isDesktopWebViewport());

  const [scaleConfig, setScaleConfig] = useState<UIScaleConfig>(() => ({
    appZoom: Math.round(getDensityScaleFactor(scale, isNativeAndroid(), isDesktopWeb) * 100),
  }));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const syncViewport = () => setIsDesktopWeb(mq.matches);
    syncViewport();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', syncViewport);
      return () => mq.removeEventListener('change', syncViewport);
    }
    mq.addListener(syncViewport);
    return () => mq.removeListener(syncViewport);
  }, []);

  // Apply density & font scaling to root document before paint
  useIsomorphicLayoutEffect(() => {
    try {
      if (typeof document === 'undefined') return;
      const isNative = isNativeAndroid();
      const factor = getDensityScaleFactor(scale, isNative, isDesktopWeb);
      const root = document.documentElement;

      // Update HTML root attributes and styles (platform-scoped so Android APK remains untouched)
      root.setAttribute('data-ui-density', scale);
      root.setAttribute('data-ui-platform', isNative ? 'android-apk' : 'web');
      root.style.setProperty('--app-density-scale', String(factor));

      // Tailwind rem units dynamically scale with root font-size:
      // 16px default * factor
      if (factor === 1.0) {
        root.style.fontSize = '';
      } else {
        root.style.fontSize = `${(factor * 100).toFixed(1)}%`;
      }

      setScaleConfig((prev) => {
        const nextZoom = Math.round(factor * 100);
        return prev.appZoom === nextZoom ? prev : { ...prev, appZoom: nextZoom };
      });

      // Persist in Encrypted Vault
      secureStorage.setItem(LOCAL_STORAGE_UI_DENSITY_KEY, scale);
      secureStorage.setItem(LOCAL_STORAGE_UI_SCALE_KEY, scale);

      // Dispatch custom event for any listening subcomponents
      window.dispatchEvent(new CustomEvent('ui-scale-changed', { detail: { scale, factor, isNative, isDesktopWeb } }));
    } catch (e) {
      console.warn('Could not apply UI scale:', e);
    }
  }, [scale, isDesktopWeb]);

  const setScale = useCallback((newScale: UiScale | string) => {
    const normalized = normalizeDensity(newScale);
    setScaleState(normalized);
    const factor = getDensityScaleFactor(normalized, isNativeAndroid(), isDesktopWeb);
    setScaleConfig({ appZoom: Math.round(factor * 100) });
  }, [isDesktopWeb]);

  const updateScaleConfig = useCallback((updates: Partial<UIScaleConfig>) => {
    setScaleConfig((prev) => ({ ...prev, ...updates }));
  }, []);

  const resetToDefaults = useCallback(() => {
    setScale('standard');
  }, [setScale]);

  return {
    scaleConfig,
    updateScaleConfig,
    resetToDefaults,
    scale,
    setScale,
  };
}

export { useUIScale as useUiScale };
