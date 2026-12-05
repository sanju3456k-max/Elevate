import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type React from 'react';

interface RectSnapshot {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface UsePlayerMorphOptions {
  isMinimized: boolean;
  isDisabled?: boolean;
  externalHostRef?: React.MutableRefObject<HTMLDivElement | null>;
  onMinimize: () => void;
  onExpand: () => void;
  onDismiss?: () => void;
}

const MORPH_DURATION_MS = 320;
const MORPH_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, [role="button"]';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  if (
    document.documentElement.classList.contains('lean-mode') ||
    document.body?.classList.contains('lean-mode')
  ) {
    return true;
  }
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function readRect(el: HTMLElement | null): RectSnapshot | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

export function usePlayerMorphTransition({
  isMinimized,
  isDisabled = false,
  externalHostRef,
  onMinimize,
  onExpand,
  onDismiss,
}: UsePlayerMorphOptions) {
  const internalHostRef = useRef<HTMLDivElement | null>(null);
  const hostRef = externalHostRef || internalHostRef;
  const videoStageRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const secondarySheetRef = useRef<HTMLDivElement | null>(null);
  const miniStripRef = useRef<HTMLDivElement | null>(null);

  const [isMorphing, setIsMorphing] = useState(false);

  const prevMinimizedRef = useRef<boolean>(isMinimized);
  const didMountRef = useRef<boolean>(false);
  const isMorphingRef = useRef<boolean>(false);
  const pendingFromRectRef = useRef<RectSnapshot | null>(null);
  const lastStableRectRef = useRef<RectSnapshot | null>(null);
  const morphTimerRef = useRef<number | null>(null);
  const rafIdsRef = useRef<number[]>([]);

  // Pointer drag state (kept in refs for 60/120fps DOM updates without React re-renders)
  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    startTime: number;
    lastY: number;
    lastTime: number;
    vx: number;
    vy: number;
    axis: 'none' | 'y-down' | 'y-up' | 'x-dismiss';
    wasMinimized: boolean;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastY: 0,
    lastTime: 0,
    vx: 0,
    vy: 0,
    axis: 'none',
    wasMinimized: false,
  });
  const suppressClickUntilRef = useRef<number>(0);

  const clearScheduledRafs = useCallback(() => {
    rafIdsRef.current.forEach((id) => cancelAnimationFrame(id));
    rafIdsRef.current = [];
  }, []);

  const resetAllInlineStyles = useCallback(() => {
    const stage = videoStageRef.current;
    const host = hostRef.current;
    const sheet = sheetRef.current;
    const secondary = secondarySheetRef.current;
    const miniStrip = miniStripRef.current;

    if (stage) {
      stage.style.transition = '';
      stage.style.transform = '';
      stage.style.transformOrigin = '';
      stage.style.willChange = '';
      stage.style.borderRadius = '';
      stage.style.zIndex = '';
    }
    if (host) {
      host.style.transition = '';
      host.style.transform = '';
      host.style.opacity = '';
      host.style.overflow = '';
      host.style.backgroundColor = '';
      host.style.boxShadow = '';
    }
    [sheet, secondary].forEach((panel) => {
      if (!panel) return;
      panel.style.transition = '';
      panel.style.transform = '';
      panel.style.opacity = '';
      panel.style.willChange = '';
    });
    if (miniStrip) {
      miniStrip.style.transition = '';
      miniStrip.style.opacity = '';
      miniStrip.style.transform = '';
    }
  }, [hostRef]);

  const finishMorph = useCallback(() => {
    if (morphTimerRef.current !== null) {
      window.clearTimeout(morphTimerRef.current);
      morphTimerRef.current = null;
    }
    clearScheduledRafs();
    resetAllInlineStyles();
    isMorphingRef.current = false;
    setIsMorphing(false);
    const settledRect = readRect(videoStageRef.current);
    if (settledRect) {
      lastStableRectRef.current = settledRect;
    }
  }, [clearScheduledRafs, resetAllInlineStyles]);

  /** Snapshot current live stage rectangle immediately before toggling isMinimized. */
  const captureBeforeTransition = useCallback(() => {
    const rect = readRect(videoStageRef.current);
    if (rect) {
      pendingFromRectRef.current = rect;
      lastStableRectRef.current = rect;
    }
  }, []);

  // Keep lastStableRectRef fresh at rest & on resize so even external state changes morph smoothly
  useEffect(() => {
    const syncRect = () => {
      if (isMorphingRef.current || dragStateRef.current.active) return;
      const r = readRect(videoStageRef.current);
      if (r) lastStableRectRef.current = r;
    };
    const t = window.setTimeout(syncRect, 60);
    window.addEventListener('resize', syncRect, { passive: true });
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', syncRect);
    };
  }, [isMinimized, isDisabled]);

  // Synchronous FLIP GPU Morph whenever isMinimized flips
  useLayoutEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      prevMinimizedRef.current = isMinimized;
      lastStableRectRef.current = readRect(videoStageRef.current);
      return;
    }

    const wasMinimized = prevMinimizedRef.current;
    prevMinimizedRef.current = isMinimized;
    if (wasMinimized === isMinimized) return;

    if (isDisabled || prefersReducedMotion()) {
      pendingFromRectRef.current = null;
      finishMorph();
      return;
    }

    const stage = videoStageRef.current;
    const host = hostRef.current;
    const fromRect = pendingFromRectRef.current || lastStableRectRef.current;
    pendingFromRectRef.current = null;

    if (!stage || !fromRect) {
      finishMorph();
      return;
    }

    if (morphTimerRef.current !== null) {
      window.clearTimeout(morphTimerRef.current);
      morphTimerRef.current = null;
    }
    clearScheduledRafs();
    resetAllInlineStyles();

    const toRect = readRect(stage);
    if (!toRect) {
      finishMorph();
      return;
    }

    const dx = fromRect.left - toRect.left;
    const dy = fromRect.top - toRect.top;
    const sx = fromRect.width / Math.max(1, toRect.width);
    const sy = fromRect.height / Math.max(1, toRect.height);

    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01) {
      finishMorph();
      return;
    }

    isMorphingRef.current = true;
    setIsMorphing(true);

    // Prevent outer host from clipping or flashing an empty dock box during flight
    if (host) {
      host.style.overflow = 'visible';
      if (isMinimized) {
        host.style.backgroundColor = 'transparent';
        host.style.boxShadow = 'none';
      }
    }

    // Frame 0: Invert video stage back to its exact previous visual rect without transitions
    stage.style.transition = 'none';
    stage.style.transformOrigin = 'top left';
    stage.style.willChange = 'transform';
    stage.style.zIndex = '60';
    stage.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
    stage.style.borderRadius = isMinimized ? '0px' : '16px';

    const sheet = sheetRef.current;
    const secondary = secondarySheetRef.current;
    const miniStrip = miniStripRef.current;

    if (!isMinimized) {
      [sheet, secondary].forEach((panel) => {
        if (!panel) return;
        panel.style.transition = 'none';
        panel.style.willChange = 'transform, opacity';
        panel.style.opacity = '0';
        panel.style.transform = 'translate3d(0, 28px, 0)';
      });
    }
    if (isMinimized && miniStrip) {
      miniStrip.style.transition = 'none';
      miniStrip.style.opacity = '0';
      miniStrip.style.transform = 'translate3d(0, 8px, 0)';
    }

    // Flush style synchronously before scheduling target transition
    void stage.offsetWidth;

    const r1 = requestAnimationFrame(() => {
      const r2 = requestAnimationFrame(() => {
        if (!stage) return;
        stage.style.transition = `transform ${MORPH_DURATION_MS}ms ${MORPH_EASE}, border-radius ${MORPH_DURATION_MS}ms ${MORPH_EASE}`;
        stage.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
        stage.style.borderRadius = '';

        if (isMinimized && host) {
          host.style.transition = `background-color ${MORPH_DURATION_MS}ms ease-out`;
          host.style.backgroundColor = '';
          host.style.boxShadow = '';
        }

        if (!isMinimized) {
          [sheet, secondary].forEach((panel) => {
            if (!panel) return;
            panel.style.transition = `transform ${MORPH_DURATION_MS}ms ${MORPH_EASE}, opacity 240ms ease-out`;
            panel.style.opacity = '1';
            panel.style.transform = 'translate3d(0, 0, 0)';
          });
        }
        if (isMinimized && miniStrip) {
          miniStrip.style.transition = `opacity 200ms ease-out 110ms, transform 220ms ${MORPH_EASE} 90ms`;
          miniStrip.style.opacity = '1';
          miniStrip.style.transform = 'translate3d(0, 0, 0)';
        }
      });
      rafIdsRef.current.push(r2);
    });
    rafIdsRef.current.push(r1);

    const onTransitionEnd = (ev: TransitionEvent) => {
      if (ev.target === stage && ev.propertyName === 'transform') {
        stage.removeEventListener('transitionend', onTransitionEnd);
        finishMorph();
      }
    };
    stage.addEventListener('transitionend', onTransitionEnd);

    morphTimerRef.current = window.setTimeout(() => {
      stage.removeEventListener('transitionend', onTransitionEnd);
      finishMorph();
    }, MORPH_DURATION_MS + 60);
  }, [isMinimized, isDisabled, clearScheduledRafs, finishMorph, resetAllInlineStyles]);

  useEffect(() => {
    return () => {
      if (morphTimerRef.current !== null) {
        window.clearTimeout(morphTimerRef.current);
      }
      clearScheduledRafs();
    };
  }, [clearScheduledRafs]);

  // Interactive YouTube swipe-down (Expanded -> Mini) & swipe-up / swipe-away (Mini -> Expanded / Dismiss)
  const onStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (isDisabled || isMorphingRef.current || prefersReducedMotion()) return;
      if (e.button !== 0) return;
      // Ignore buttons, inputs, or mouse clicks unless dragging miniplayer
      if (e.pointerType === 'mouse' && !isMinimized) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest(INTERACTIVE_SELECTOR)) return;

      captureBeforeTransition();
      const now = performance.now();
      dragStateRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: now,
        lastY: e.clientY,
        lastTime: now,
        vx: 0,
        vy: 0,
        axis: 'none',
        wasMinimized: isMinimized,
      };
    },
    [isDisabled, isMinimized, captureBeforeTransition]
  );

  const onStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const ds = dragStateRef.current;
      if (!ds.active || ds.pointerId !== e.pointerId) return;

      // Never hijack a hold-to-2x / drag-to-lock-speed gesture as a miniplayer swipe
      if (typeof document !== 'undefined' && document.body.dataset.elevateHold2xActive === '1') {
        ds.active = false;
        ds.axis = 'none';
        ds.pointerId = null;
        resetAllInlineStyles();
        return;
      }

      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      const now = performance.now();
      const dt = Math.max(8, now - ds.lastTime);
      ds.vy = (e.clientY - ds.lastY) / dt;
      ds.vx = dx / Math.max(8, now - ds.lastTime);
      ds.lastY = e.clientY;
      ds.lastTime = now;

      if (ds.axis === 'none') {
        if (!ds.wasMinimized) {
          // Only an immediate swipe-down (< 300ms hold) transitions to miniplayer;
          // holding stationary >= 300ms then dragging is reserved for hold-and-drag gestures (e.g. 2x speed lock).
          if (now - ds.startTime >= 300) {
            ds.active = false;
            return;
          }
          if (dy > 16 && dy > Math.abs(dx) * 1.45) {
            ds.axis = 'y-down';
          } else if (Math.abs(dx) > 22 && Math.abs(dx) > Math.abs(dy) * 1.3) {
            ds.active = false;
            return;
          } else {
            return;
          }
        } else {
          if (dy < -12 && Math.abs(dy) > Math.abs(dx) * 1.25) {
            ds.axis = 'y-up';
          } else if (onDismiss && Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.25) {
            ds.axis = 'x-dismiss';
          } else {
            return;
          }
        }
      }

      const stage = videoStageRef.current;
      const host = hostRef.current;
      const sheet = sheetRef.current;
      const secondary = secondarySheetRef.current;

      if (ds.axis === 'y-down' && stage) {
        const clampedDy = Math.max(0, Math.min(340, dy));
        const p = Math.min(1, clampedDy / 260);
        const scale = 1 - p * 0.24;
        const shiftX = dx * 0.14 + p * 20;
        const shiftY = clampedDy * 0.78;
        stage.style.transition = 'none';
        stage.style.transformOrigin = 'top center';
        stage.style.willChange = 'transform';
        stage.style.zIndex = '60';
        stage.style.transform = `translate3d(${shiftX}px, ${shiftY}px, 0) scale(${scale})`;
        stage.style.borderRadius = `${Math.round(p * 18)}px`;
        [sheet, secondary].forEach((panel) => {
          if (!panel) return;
          panel.style.transition = 'none';
          panel.style.opacity = `${Math.max(0, 1 - p * 1.35)}`;
          panel.style.transform = `translate3d(0, ${Math.round(p * 28)}px, 0)`;
        });
        if (host) {
          host.style.overflow = 'visible';
        }
      } else if (ds.axis === 'y-up' && host) {
        const clampedUp = Math.min(0, Math.max(-180, dy));
        const p = Math.min(1, Math.abs(clampedUp) / 140);
        host.style.transition = 'none';
        host.style.transform = `translate3d(0, ${clampedUp * 0.85}px, 0) scale(${1 + p * 0.06})`;
      } else if (ds.axis === 'x-dismiss' && host) {
        host.style.transition = 'none';
        host.style.transform = `translate3d(${dx}px, 0, 0)`;
        host.style.opacity = `${Math.max(0.15, 1 - Math.abs(dx) / 190)}`;
      }
    },
    [onDismiss, resetAllInlineStyles]
  );

  const onStagePointerUpOrCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const ds = dragStateRef.current;
      if (!ds.active || ds.pointerId !== e.pointerId) return;

      if (typeof document !== 'undefined' && document.body.dataset.elevateHold2xActive === '1') {
        ds.active = false;
        ds.axis = 'none';
        ds.pointerId = null;
        resetAllInlineStyles();
        return;
      }

      const axis = ds.axis;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      const vy = ds.vy;
      ds.active = false;
      ds.axis = 'none';
      ds.pointerId = null;

      if (axis === 'none') return;

      suppressClickUntilRef.current = performance.now() + 260;

      const stage = videoStageRef.current;
      const host = hostRef.current;
      const sheet = sheetRef.current;
      const secondary = secondarySheetRef.current;

      if (axis === 'y-down') {
        if (dy > 90 || vy > 0.55) {
          captureBeforeTransition();
          [sheet, secondary].forEach((panel) => {
            if (!panel) return;
            panel.style.transition = '';
            panel.style.opacity = '';
            panel.style.transform = '';
          });
          onMinimize();
          return;
        }
        if (stage) {
          stage.style.transition = `transform 260ms ${MORPH_EASE}, border-radius 260ms ${MORPH_EASE}`;
          stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
          stage.style.borderRadius = '';
        }
        [sheet, secondary].forEach((panel) => {
          if (!panel) return;
          panel.style.transition = `transform 260ms ${MORPH_EASE}, opacity 200ms ease-out`;
          panel.style.opacity = '1';
          panel.style.transform = 'translate3d(0, 0, 0)';
        });
        window.setTimeout(() => {
          if (!isMorphingRef.current && !dragStateRef.current.active) {
            resetAllInlineStyles();
          }
        }, 280);
      } else if (axis === 'y-up') {
        if (dy < -42 || vy < -0.45) {
          captureBeforeTransition();
          if (host) {
            host.style.transition = '';
            host.style.transform = '';
          }
          onExpand();
          return;
        }
        if (host) {
          host.style.transition = `transform 240ms ${MORPH_EASE}`;
          host.style.transform = 'translate3d(0, 0, 0) scale(1)';
          window.setTimeout(() => {
            if (!dragStateRef.current.active && !isMorphingRef.current && host) {
              host.style.transition = '';
              host.style.transform = '';
            }
          }, 260);
        }
      } else if (axis === 'x-dismiss') {
        if (onDismiss && Math.abs(dx) > 95) {
          if (host) {
            const exitX = dx > 0 ? 380 : -380;
            host.style.transition = 'transform 180ms ease-in, opacity 180ms ease-in';
            host.style.transform = `translate3d(${exitX}px, 0, 0)`;
            host.style.opacity = '0';
            window.setTimeout(() => {
              resetAllInlineStyles();
              onDismiss();
            }, 170);
            return;
          }
          onDismiss();
          return;
        }
        if (host) {
          host.style.transition = `transform 240ms ${MORPH_EASE}, opacity 200ms ease-out`;
          host.style.transform = 'translate3d(0, 0, 0)';
          host.style.opacity = '1';
          window.setTimeout(() => {
            if (!dragStateRef.current.active && host) {
              host.style.transition = '';
              host.style.transform = '';
              host.style.opacity = '';
            }
          }, 260);
        }
      }
    },
    [captureBeforeTransition, onDismiss, onExpand, onMinimize, resetAllInlineStyles]
  );

  const shouldSuppressClick = useCallback(
    () => performance.now() < suppressClickUntilRef.current,
    []
  );

  const triggerMinimize = useCallback(
    (cb?: () => void) => {
      captureBeforeTransition();
      if (cb) cb();
      else onMinimize();
    },
    [captureBeforeTransition, onMinimize]
  );

  const triggerExpand = useCallback(
    (cb?: () => void) => {
      captureBeforeTransition();
      if (cb) cb();
      else onExpand();
    },
    [captureBeforeTransition, onExpand]
  );

  return {
    hostRef,
    videoStageRef,
    sheetRef,
    secondarySheetRef,
    miniStripRef,
    isMorphing,
    captureBeforeTransition,
    triggerMinimize,
    triggerExpand,
    shouldSuppressClick,
    dragHandlers: {
      onPointerDown: onStagePointerDown,
      onPointerMove: onStagePointerMove,
      onPointerUp: onStagePointerUpOrCancel,
      onPointerCancel: onStagePointerUpOrCancel,
    },
  };
}
