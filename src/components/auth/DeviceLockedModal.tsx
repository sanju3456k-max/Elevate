import React, { useState } from 'react';
import { APP_BRAND } from '../../config/appBrand';
import {
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  Laptop,
  RefreshCw,
  CheckCircle2,
  LogOut,
  MessageCircle,
} from 'lucide-react';
import { submitDeviceResetRequest, type DeviceLockStatus } from '../../lib/deviceAuthService';
import type { User } from 'firebase/auth';

interface DeviceLockedModalProps {
  status: DeviceLockStatus;
  currentUser: User | null;
  onSignOut: () => void;
  onRetryCheck?: () => Promise<boolean> | boolean | void;
}

const PRESET_REASONS = [
  'Switched to a new phone / device',
  'Reinstalled app or cleared browser data',
  'Previous device lost or damaged',
  'Other',
] as const;

export const DeviceLockedModal: React.FC<DeviceLockedModalProps> = ({
  status,
  currentUser,
  onSignOut,
  onRetryCheck,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [checkHint, setCheckHint] = useState<string | null>(null);
  const [selectedReason, setSelectedReason] = useState<string>(PRESET_REASONS[0]);
  const [customReason, setCustomReason] = useState('');

  const finalReason =
    selectedReason === 'Other'
      ? customReason.trim() || 'Device change requested'
      : selectedReason;

  const handleSubmit = async () => {
    if (!currentUser || isSubmitting) return;
    if (selectedReason === 'Other' && !customReason.trim()) {
      setCheckHint('Please enter a brief reason for switching devices.');
      return;
    }
    setCheckHint(null);
    setIsSubmitting(true);
    const ok = await submitDeviceResetRequest(currentUser, finalReason);
    setIsSubmitting(false);
    if (ok) {
      setIsSubmitted(true);
    } else {
      setCheckHint('Could not send request. Please check your connection and try again.');
    }
  };

  const handleRetryCheck = async () => {
    if (!onRetryCheck || isChecking) return;
    setIsChecking(true);
    setCheckHint(null);
    try {
      const unlocked = await onRetryCheck();
      if (unlocked === false) {
        setCheckHint('Still awaiting Master Admin approval. Please check again shortly.');
      }
    } finally {
      setIsChecking(false);
    }
  };

  const formattedRegDate = status.registeredDeviceAt
    ? new Date(status.registeredDeviceAt).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  const blockedReason = status.blockedReason || 'device_mismatch';
  const isSecurityEnvironmentBlock =
    blockedReason === 'emulator_blocked' ||
    blockedReason === 'cloned_blocked' ||
    blockedReason === 'tamper_blocked' ||
    blockedReason === 'root_blocked';

  const envTitle =
    blockedReason === 'emulator_blocked'
      ? 'Emulator Not Supported'
      : blockedReason === 'cloned_blocked'
      ? 'Cloned App Not Permitted'
      : blockedReason === 'root_blocked'
      ? 'Rooted Device Not Permitted'
      : 'App Integrity Check Failed';

  const envSubtitle =
    blockedReason === 'emulator_blocked'
      ? 'Please sign in on a genuine Android phone or standard web browser.'
      : blockedReason === 'cloned_blocked'
      ? 'Dual-space and app-cloning environments are disabled for security.'
      : blockedReason === 'root_blocked'
      ? 'For exam and content security, Elevate cannot run on rooted devices.'
      : `Please install the official ${APP_BRAND.name} release build.`;

  return (
    <div className="w-full max-w-[440px] max-h-[calc(100dvh-2rem)] bg-white dark:bg-[#16181f] rounded-2xl shadow-2xl border border-slate-200 dark:border-zinc-800 overflow-hidden text-slate-900 dark:text-zinc-100 flex flex-col animate-fade-in select-none">
      {/* Minimal Header */}
      <div className="px-5 pt-5 pb-3.5 border-b border-slate-100 dark:border-zinc-800/80 flex items-start gap-3 shrink-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isSecurityEnvironmentBlock
                ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                : 'bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-100'
            }`}
          >
            {isSecurityEnvironmentBlock ? (
              <ShieldAlert className="w-5 h-5" />
            ) : (
              <ShieldCheck className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              {isSecurityEnvironmentBlock ? envTitle : 'Device Verification Required'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
              {isSecurityEnvironmentBlock
                ? envSubtitle
                : 'Your account is linked to another device. Sign in on that device or request a switch below.'}
            </p>
          </div>
        </div>

      {/* Scrollable Body for Portrait & Landscape */}
      <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
          {!isSecurityEnvironmentBlock && (
            <>
              {/* Option 1: Continue on previous device */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-slate-200/80 dark:border-zinc-800 flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Laptop className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Registered Device
                  </p>
                  <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate mt-0.5">
                    {status.registeredDeviceLabel || 'Previous Registered Device'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                    {formattedRegDate ? `Linked ${formattedRegDate} · ` : ''}
                    Sign in there for immediate access
                  </p>
                </div>
              </div>

              {/* Option 2: Switch to this device */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                      This Device
                    </p>
                    <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100 truncate mt-0.5">
                      {status.currentDeviceLabel || 'Current Device'}
                    </p>
                  </div>
                </div>

                {!isSubmitted ? (
                  <div className="space-y-2.5 pt-1 border-t border-slate-100 dark:border-zinc-800/80">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-600 dark:text-zinc-300 block mb-1.5">
                        Reason for device change
                      </label>
                      <select
                        value={selectedReason}
                        onChange={(e) => {
                          setSelectedReason(e.target.value);
                          setCheckHint(null);
                        }}
                        className="w-full text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 font-medium text-slate-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-blue-500/40"
                      >
                        {PRESET_REASONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>

                    {selectedReason === 'Other' && (
                      <input
                        type="text"
                        maxLength={200}
                        value={customReason}
                        onChange={(e) => {
                          setCustomReason(e.target.value);
                          setCheckHint(null);
                        }}
                        placeholder="Describe your reason (e.g., formatted phone)"
                        className="w-full text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40"
                      />
                    )}

                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={isSubmitting}
                      className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-slate-900 font-semibold text-xs flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer border-none"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSubmitting ? 'animate-spin' : ''}`} />
                      <span>{isSubmitting ? 'Sending Request...' : 'Send Change Request'}</span>
                    </button>

                    {onRetryCheck && (
                      <button
                        type="button"
                        onClick={handleRetryCheck}
                        disabled={isChecking}
                        className="w-full py-2 rounded-xl bg-transparent hover:bg-slate-100 dark:hover:bg-zinc-800/70 text-slate-600 dark:text-zinc-300 font-medium text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50 cursor-pointer border-none"
                      >
                        <RefreshCw className={`w-3 h-3 ${isChecking ? 'animate-spin' : ''}`} />
                        <span>{isChecking ? 'Checking...' : 'Already Approved? Refresh Access'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-100 dark:border-zinc-800/80 space-y-2.5">
                    <div className="flex items-start gap-2.5 text-left">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100">
                          Change request sent
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                          Reason: {finalReason}. This screen will unlock automatically once approved.
                        </p>
                      </div>
                    </div>
                    {onRetryCheck && (
                      <button
                        type="button"
                        onClick={handleRetryCheck}
                        disabled={isChecking}
                        className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-slate-900 font-semibold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50 cursor-pointer border-none"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                        <span>{isChecking ? 'Checking Status...' : 'Check Approval Status'}</span>
                      </button>
                    )}
                  </div>
                )}

                {checkHint && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 font-medium text-center">
                    {checkHint}
                  </p>
                )}
              </div>
            </>
          )}
        </div>

      {/* Minimal Footer */}
      <div className="px-5 py-3.5 bg-slate-50 dark:bg-zinc-900/50 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <a
          href={`mailto:sanju3456k@gmail.com?subject=${encodeURIComponent(`${APP_BRAND.name} Device Change Approval`)}&body=${encodeURIComponent(`Hi Admin,\n\nI need a device change approval for my ${APP_BRAND.name} account${status.userEmail ? ` (${status.userEmail})` : ''}.\n\nReason: ${finalReason}`)}`}
          className="text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 inline-flex items-start gap-1.5 transition no-underline min-w-0"
        >
          <MessageCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-all leading-snug">
            Support: <span className="font-semibold text-slate-800 dark:text-zinc-200">sanju3456k@gmail.com</span>
          </span>
        </a>

        <button
          type="button"
          onClick={onSignOut}
          className="px-3.5 py-1.5 rounded-lg bg-slate-200/80 dark:bg-zinc-800 hover:bg-slate-300/80 dark:hover:bg-zinc-700 text-slate-800 dark:text-zinc-200 text-xs font-semibold border-none cursor-pointer inline-flex items-center gap-1.5 transition shrink-0 ml-auto"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
};
