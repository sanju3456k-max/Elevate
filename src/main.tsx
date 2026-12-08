import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import katex from 'katex';
import renderMathInElement from 'katex/contrib/auto-render';
import 'material-symbols/outlined.css';

import { normalizeLatexMath, PIPELINE_KATEX_MACROS } from './lib/mathPipeline/katexCore';

// Expose KaTeX & enhanced auto-render globally on top window so all preview iframes & print windows inherit them instantly
if (typeof window !== 'undefined') {
  const actualKatex = (katex as any)?.renderToString ? katex : ((katex as any)?.default || katex);
  const rawRenderMath = typeof renderMathInElement === 'function'
    ? renderMathInElement
    : ((renderMathInElement as any)?.default || renderMathInElement);

  const enhancedRenderMath = (element: HTMLElement, userOptions: any = {}) => {
    if (!element) return;
    const userPreProcess = userOptions?.preProcess;
    const mergedOptions = {
      ...userOptions,
      delimiters: userOptions?.delimiters || [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true }
      ],
      macros: {
        ...PIPELINE_KATEX_MACROS,
        ...(userOptions?.macros || {})
      },
      throwOnError: false,
      preProcess: (math: string) => {
        let processed = math ? math.trim() : '';
        if (typeof userPreProcess === 'function') {
          processed = userPreProcess(processed) || processed;
        }
        return normalizeLatexMath(processed, false);
      }
    };
    return rawRenderMath(element, mergedOptions);
  };

  (window as any).katex = actualKatex;
  (window as any).renderMathInElement = enhancedRenderMath;
}

// Official Material 3 Web Components Registrations
import '@material/web/button/filled-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/elevated-button.js';
import '@material/web/button/filled-tonal-button.js';
import '@material/web/button/text-button.js';
import '@material/web/fab/fab.js';
import '@material/web/fab/branded-fab.js';
import '@material/web/iconbutton/icon-button.js';
import '@material/web/iconbutton/filled-icon-button.js';
import '@material/web/iconbutton/filled-tonal-icon-button.js';
import '@material/web/iconbutton/outlined-icon-button.js';
import '@material/web/chips/chip-set.js';
import '@material/web/chips/filter-chip.js';
import '@material/web/chips/assist-chip.js';
import '@material/web/chips/suggestion-chip.js';
import '@material/web/chips/input-chip.js';
import '@material/web/list/list.js';
import '@material/web/list/list-item.js';
import '@material/web/menu/menu.js';
import '@material/web/menu/menu-item.js';
import '@material/web/select/outlined-select.js';
import '@material/web/select/filled-select.js';
import '@material/web/select/select-option.js';
import '@material/web/dialog/dialog.js';
import '@material/web/divider/divider.js';
import '@material/web/progress/linear-progress.js';
import '@material/web/progress/circular-progress.js';
import '@material/web/switch/switch.js';
import '@material/web/checkbox/checkbox.js';
import '@material/web/radio/radio.js';
import '@material/web/slider/slider.js';
import '@material/web/tabs/tabs.js';
import '@material/web/tabs/primary-tab.js';
import '@material/web/tabs/secondary-tab.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/textfield/filled-text-field.js';
import '@material/web/ripple/ripple.js';
import '@material/web/elevation/elevation.js';
import '@material/web/icon/icon.js';

import App from './App.tsx';
import { RootErrorBoundary } from './components/RootErrorBoundary.tsx';
import './index.css';
import { registerServiceWorker } from './serviceWorkerRegistration';
import { applyM3ThemeToDOM } from './lib/m3Theme';
import { initSecureVault, flushSecureVaultWrites } from './lib/secureStorage';

// Initialize dynamic M3 theme token variables
applyM3ThemeToDOM();

// Register Service Worker for Chrome PWA / WebAPK support
registerServiceWorker();

if (typeof window !== 'undefined') {
  const handleFirestoreInternalAssertion = (errLike: unknown): boolean => {
    const msg = String((errLike as any)?.message || errLike || '');
    if (msg.includes('FIRESTORE') && msg.includes('INTERNAL ASSERTION FAILED')) {
      console.warn('[Elevate] Intercepted transient Firestore internal assertion:', msg);
      try {
        const key = 'elevate_firestore_assertion_reload_ts';
        const lastTs = Number(sessionStorage.getItem(key) || '0');
        if (!Number.isFinite(lastTs) || Date.now() - lastTs > 15_000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      } catch {}
      return true;
    }
    return false;
  };

  window.addEventListener('error', (event) => {
    if (handleFirestoreInternalAssertion(event.error || event.message)) {
      event.preventDefault();
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (handleFirestoreInternalAssertion(event.reason)) {
      event.preventDefault();
    }
  });

  window.addEventListener('pagehide', () => {
    flushSecureVaultWrites().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushSecureVaultWrites().catch(() => {});
    }
  });
}

async function bootstrapApp() {
  await Promise.race([
    initSecureVault().catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  ]);

  const rootElement = document.getElementById('root');
  if (rootElement) {
    createRoot(rootElement).render(
      <StrictMode>
        <RootErrorBoundary>
          <App />
        </RootErrorBoundary>
      </StrictMode>,
    );
  }
}

void bootstrapApp();

