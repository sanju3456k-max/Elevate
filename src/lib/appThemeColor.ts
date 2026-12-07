/**
 * Centralized Status Bar & PWA Theme-Color Synchronizer
 * 
 * Eliminates duplicate meta tags, conflicting media queries, and rapid
 * mutation drops that cause Android WebAPK status bars to flicker and fall back to black.
 */

import { syncNativeStatusBarTheme } from './nativeHardwareBridge';

let lastAppliedColor = '';

function isColorDark(color: string): boolean {
  const c = color.trim().toLowerCase();
  if (c.startsWith('#')) {
    let hex = c.slice(1);
    if (hex.length === 3) {
      hex = hex.split('').map((ch) => ch + ch).join('');
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        return luminance < 0.5;
      }
    }
  }
  const rgbMatch = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance < 0.5;
  }
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

export function setAppThemeColor(color: string): void {
  if (typeof document === 'undefined') return;

  try {
    // Keep root HTML and body background color synchronized with the active status bar theme
    // This ensures desktop & mobile PWA window frames and canvas overscroll match seamlessly
    if (document.documentElement && document.documentElement.style.backgroundColor !== color) {
      document.documentElement.style.backgroundColor = color;
    }
    if (document.body && document.body.style.backgroundColor !== color) {
      document.body.style.backgroundColor = color;
    }

    // Avoid redundant DOM updates to meta tags if the color hasn't changed
    if (lastAppliedColor.toLowerCase() === color.toLowerCase()) return;

    let meta = document.getElementById('app-theme-color-meta') as HTMLMetaElement | null;
    if (!meta) {
      meta = document.querySelector('meta[name="theme-color"]');
    }

    if (meta) {
      meta.id = 'app-theme-color-meta';
      meta.removeAttribute('media');
      meta.setAttribute('content', color);
    } else {
      meta = document.createElement('meta');
      meta.id = 'app-theme-color-meta';
      meta.name = 'theme-color';
      meta.content = color;
      document.head.appendChild(meta);
    }

    // Clean up any stray/duplicate theme-color meta tags that confuse Chromium WebAPK
    const allThemeMetas = document.querySelectorAll('meta[name="theme-color"]');
    allThemeMetas.forEach((m) => {
      if (m !== meta) {
        m.remove();
      }
    });

    lastAppliedColor = color;
    syncNativeStatusBarTheme(isColorDark(color));
  } catch (err) {
    console.warn('Status bar theme color sync error:', err);
  }
}
