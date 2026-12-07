import React from 'react';

export interface StudioPageLoaderProps {
  label?: string;
  fullscreen?: boolean;
}

/**
 * Lightweight Material 3 opener shell rendered immediately (<16ms) while
 * heavy lazy-loaded workspaces (TestRunner, TestEditor, OMR Studio, Analytics)
 * hydrate on the next frame.
 */
export const StudioPageLoader: React.FC<StudioPageLoaderProps> = ({
  label = 'Opening workspace…',
  fullscreen = true,
}) => {
  return (
    <div
      className={`${
        fullscreen
          ? 'fixed inset-0 z-50 min-h-[100dvh]'
          : 'w-full flex-1 min-h-[60vh] rounded-[24px]'
      } bg-[#f8fafd] dark:bg-[#0b0c10] flex flex-col items-center justify-center p-6 select-none`}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col items-center gap-4 max-w-xs w-full text-center">
        <div className="relative w-11 h-11 flex items-center justify-center">
          <div className="w-11 h-11 rounded-full border-[3px] border-[#d3e3fd] dark:border-[#1f2937] border-t-[#0b57d0] dark:border-t-[#a8c7fa] animate-spin" />
        </div>
        <p className="text-sm font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] tracking-tight">
          {label}
        </p>
        <div className="w-full space-y-2.5 pt-2 opacity-60">
          <div className="h-3 rounded-full bg-slate-200 dark:bg-zinc-800 w-3/4 mx-auto animate-pulse" />
          <div className="h-3 rounded-full bg-slate-200 dark:bg-zinc-800 w-1/2 mx-auto animate-pulse" />
        </div>
      </div>
    </div>
  );
};
