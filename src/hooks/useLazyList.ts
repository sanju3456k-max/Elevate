import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface UseLazyListOptions {
  /** Initial number of items to render on mount/reset (default: 24) */
  initialCount?: number;
  /** Number of additional items appended each time the sentinel intersects (default: 24) */
  step?: number;
  /** IntersectionObserver rootMargin (default: '400px') */
  rootMargin?: string;
  /** Optional key that resets visibleCount when changed (e.g. batchId/chapterId/search) */
  resetKey?: string | number | boolean | null;
  /** Ensures at least this 0-based index is visible on reset (e.g. active playlist lecture) */
  minVisibleIndex?: number;
}

export interface UseLazyListResult<T> {
  visibleItems: T[];
  visibleCount: number;
  hasMore: boolean;
  sentinelRef: React.RefObject<HTMLDivElement | null>;
  loadMore: () => void;
}

/**
 * Incrementally renders large lists using IntersectionObserver so 300-9,000+ items
 * never mount simultaneously in the DOM.
 */
export function useLazyList<T>(
  items: readonly T[],
  options: UseLazyListOptions = {}
): UseLazyListResult<T> {
  const {
    initialCount = 24,
    step = 24,
    rootMargin = '400px',
    resetKey,
    minVisibleIndex = -1,
  } = options;

  const computeInitialCount = useCallback(
    (total: number) => {
      const target =
        minVisibleIndex >= 0
          ? Math.max(initialCount, minVisibleIndex + step)
          : initialCount;
      return total > 0 ? Math.min(total, target) : target;
    },
    [initialCount, step, minVisibleIndex]
  );

  const [visibleCount, setVisibleCount] = useState<number>(() =>
    computeInitialCount(items.length)
  );
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(computeInitialCount(items.length));
  }, [resetKey, computeInitialCount]);

  useEffect(() => {
    if (minVisibleIndex >= 0 && visibleCount <= minVisibleIndex) {
      setVisibleCount((prev) =>
        Math.min(items.length, Math.max(prev, minVisibleIndex + step))
      );
    }
  }, [minVisibleIndex, visibleCount, items.length, step]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || visibleCount >= items.length) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibleCount(items.length);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(items.length, prev + step));
        }
      },
      { rootMargin }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, items.length, step, rootMargin]);

  const loadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(items.length, prev + step));
  }, [items.length, step]);

  const visibleItems = useMemo(
    () => items.slice(0, visibleCount),
    [items, visibleCount]
  );

  return {
    visibleItems,
    visibleCount,
    hasMore: visibleCount < items.length,
    sentinelRef,
    loadMore,
  };
}
