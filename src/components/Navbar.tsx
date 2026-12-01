import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  APP_UPDATE_STATUS_EVENT,
  checkForAppUpdate,
  getCachedUpdateCheckResult,
  type AppUpdateCheckResult,
} from '../lib/appUpdateService';
import { APP_BRAND } from '../config/appBrand';
import { createPortal } from 'react-dom';
import { useApp } from '../lms/LmsContext';
import { motion, AnimatePresence } from 'motion/react';
import { 
  BookOpen, 
  PlusCircle, 
  Sparkles, 
  BarChart3, 
  LogOut, 
  Cloud, 
  Sigma,
  Sun,
  Moon,
  Menu,
  X,
  History,
  ChevronRight,
  CheckCircle2,
  Layers,
  SlidersHorizontal,
  Search,
  Camera,
  Bot,
  Bell,
  Radio,
  ArrowRight,
  ArrowLeft,
  Play,
  Share2,
  ExternalLink,
  Sliders,
  CloudOff,
  HardDrive,
  User as UserIcon,
  FileText,
  Printer,
  Code,
  FileCode,
  Crown,
  ShieldCheck,
  Home,
  Megaphone,
  Building2,
  UserCheck,
  Pencil,
} from 'lucide-react';
import { getGuestDisplayName, setGuestDisplayName } from '../lib/guestIdentity';
import { getAppInstituteGuestMode, APP_INSTITUTE_CHANGED_EVENT } from '../lib/masterWorkspace';
import { GENERATED_ELEVATE_APK_META } from '../config/institutesRegistry.generated';
import { useBackHandler } from '../hooks/useBackNavigation';
import { useScrollLock } from '../hooks/useScrollLock';
import { 
  androidDrawerLeftVariants, 
  androidDropdownVariants, 
  androidBackdropVariants, 
  androidFastTransition, 
  gpuAcceleratedStyle,
  gpuTransformStyle 
} from '../lib/animationConfig';
import { APP_STYLES } from './ui/AppStyles';
import type { User } from 'firebase/auth';
import type { ActiveTab } from '../types';
import { type CachedAuthUser, isOfflineLocalOnlyMode } from '../lib/storage';
import { isMasterUser } from '../lib/masterAccount';
import { deriveRealBatchNotifications, NOTIFICATIONS_EVENT } from '../lib/notifications';
import { APP_INSTITUTE_CHANGED_EVENT } from '../lib/masterWorkspace';
import { useApp } from '../lms/LmsContext';

interface NavbarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  currentUser: User | null;
  cachedUser?: CachedAuthUser | null;
  isAuthLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  isDarkMode: boolean;
  onToggleTheme: () => void;
  onCreateNewTest?: () => void;
  onDrawerOpenChange?: (isOpen: boolean) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onOpenSettings?: () => void;
  isInsideBatch?: boolean;
  isVideoPlaying?: boolean;
  onOpenNotifications?: () => void;
  isDesktopNotificationsOpen?: boolean;
  onOpenCreatePost?: () => void;
  activeInstituteName?: string | null;
  onSwitchInstitute?: () => void;
}

// Google multi-colored G logo component
const GoogleLogoIcon = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
    />
  </svg>
);

// High-fidelity Home Dashboard SVG Icon
const HomeDashboardIcon = ({ className }: { className?: string }) => (
  <svg className={className || "w-5 h-5"} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 10.5 12 3l9 7.5V20a2 2 0 0 1-2 2h-4a1 1 0 0 1-1-1v-4a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v4a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2z" />
    <polyline points="9 22 9 12 15 12 15 22" />
  </svg>
);

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  currentUser,
  cachedUser,
  isAuthLoading,
  onSignIn,
  onSignOut,
  isDarkMode,
  onToggleTheme,
  onCreateNewTest,
  onDrawerOpenChange,
  searchQuery = '',
  onSearchChange,
  onOpenSettings,
  isInsideBatch = false,
  isVideoPlaying = false,
  onOpenNotifications,
  isDesktopNotificationsOpen = false,
  onOpenCreatePost,
  activeInstituteName,
  onSwitchInstitute,
}) => {
  const { liveClasses, setActiveLiveClassId, setIsLiveClassMinimized } = useApp();
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [guestName, setGuestName] = useState<string>(() => getGuestDisplayName());
  const [isGuestModeFlag, setIsGuestModeFlag] = useState<boolean>(() => getAppInstituteGuestMode());
  const [isEditingGuestName, setIsEditingGuestName] = useState<boolean>(false);
  const [guestNameDraft, setGuestNameDraft] = useState<string>('');
  const [hasAndroidAppUpdate, setHasAndroidAppUpdate] = useState<boolean>(
    () => getCachedUpdateCheckResult()?.status === 'update_available'
  );

  useEffect(() => {
    const handleUpdateEvt = (e: Event) => {
      const detail = (e as CustomEvent<AppUpdateCheckResult>).detail;
      if (detail) {
        setHasAndroidAppUpdate(detail.status === 'update_available');
      }
    };
    window.addEventListener(APP_UPDATE_STATUS_EVENT, handleUpdateEvt);
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android' && !getCachedUpdateCheckResult()) {
      checkForAppUpdate().catch(() => {});
    }
    return () => {
      window.removeEventListener(APP_UPDATE_STATUS_EVENT, handleUpdateEvt);
    };
  }, []);

  useEffect(() => {
    const syncGuest = () => {
      setGuestName(getGuestDisplayName());
      setIsGuestModeFlag(getAppInstituteGuestMode());
    };
    window.addEventListener(APP_INSTITUTE_CHANGED_EVENT, syncGuest);
    window.addEventListener('storage', syncGuest);
    return () => {
      window.removeEventListener(APP_INSTITUTE_CHANGED_EVENT, syncGuest);
      window.removeEventListener('storage', syncGuest);
    };
  }, []);
  const { batches, lectures, chapters, announcements, batchTests, isEnrolled, studentFeatureAccess } = useApp();
  const [readVersion, setReadVersion] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const displayUser = currentUser || cachedUser || null;
  const isMaster = isMasterUser(displayUser);
  const enrolledBatches = useMemo(() => batches.filter((b) => isEnrolled(b.id)), [batches, isEnrolled]);
  const enrolledBatchIds = useMemo(() => enrolledBatches.map((b) => b.id), [enrolledBatches]);

  // Sync real-time notification badge counts
  useEffect(() => {
    const handleUpdate = () => {
      setReadVersion((v) => v + 1);
    };
    window.addEventListener(NOTIFICATIONS_EVENT, handleUpdate);
    window.addEventListener(APP_INSTITUTE_CHANGED_EVENT, handleUpdate);
    window.addEventListener('storage', handleUpdate);
    return () => {
      window.removeEventListener(NOTIFICATIONS_EVENT, handleUpdate);
      window.removeEventListener(APP_INSTITUTE_CHANGED_EVENT, handleUpdate);
      window.removeEventListener('storage', handleUpdate);
    };
  }, []);

  const unreadCount = useMemo(() => {
    const notifs = deriveRealBatchNotifications({
      batches,
      lectures,
      chapters,
      announcements,
      batchTests,
      enrolledBatchIds,
      isMaster,
    });
    return notifs.filter((n) => !n.read).length;
  }, [batches, lectures, chapters, announcements, batchTests, enrolledBatchIds, isMaster, readVersion]);

  // Lock body & document scrolling while side drawer is open to prevent background scroll
  useScrollLock(isDrawerOpen);

  const isSearchActive = isSearchOpen || Boolean(searchQuery);

  // Focus search input on activation without triggering browser window scrolling or vertical scrollbar jump
  useEffect(() => {
    if (isSearchActive) {
      const timer = setTimeout(() => {
        searchInputRef.current?.focus({ preventScroll: true });
      }, 30);
      return () => clearTimeout(timer);
    }
  }, [isSearchActive]);

  const toggleDrawer = (open: boolean) => {
    setIsDrawerOpen(open);
    onDrawerOpenChange?.(open);
  };

  // Keyboard shortcut listener (Ctrl+K or '/') to focus top header search input (only when on home screen 'tests')
  useEffect(() => {
    if (activeTab !== 'tests') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        if (e.key === 'Escape' && isSearchOpen && !searchQuery) {
          setIsSearchOpen(false);
          (target as HTMLInputElement).blur();
        }
        return;
      }

      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || e.key === '/') {
        e.preventDefault();
        setIsSearchOpen(true);
        setTimeout(() => {
          document.getElementById('top-header-search-input')?.focus();
        }, 50);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, isSearchOpen, searchQuery]);

  // System gesture & back button integration for Navbar drawer, profile dropdown & search bar
  useBackHandler({
    isOpen: isSearchOpen,
    onBack: () => setIsSearchOpen(false),
    priority: 35,
    id: 'navbar_search',
  });

  useBackHandler({
    isOpen: isDrawerOpen,
    onBack: () => setIsDrawerOpen(false),
    priority: 30,
    id: 'navbar_drawer',
  });

  useBackHandler({
    isOpen: isProfileMenuOpen,
    onBack: () => setIsProfileMenuOpen(false),
    priority: 25,
    id: 'navbar_profile_menu',
  });

  const handleNavClick = (tab: ActiveTab) => {
    try {
      if (typeof window !== 'undefined' && window.history.state?.mockmc_layer === 'navbar_drawer') {
        window.history.replaceState({ mockmc_view: tab }, '');
      }
    } catch {}
    setActiveTab(tab);
    toggleDrawer(false);
  };

  return (
    <>
      <header className={`${
        (activeTab === 'notifications' || isInsideBatch) && !isVideoPlaying
          ? 'bg-white dark:bg-[#0b0c10]'
          : 'bg-[#e5e9f0] dark:bg-[#0b0c10]'
      } sticky top-0 z-40 transition-colors duration-200 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.45rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.5rem)] pb-2.5`}>
        <div className="max-w-[1750px] w-full mx-auto px-3 sm:px-6 lg:px-8 landscape:pl-[calc(max(0.75rem,var(--android-cutout-left,env(safe-area-inset-left,0px))))] landscape:pr-[calc(max(0.75rem,var(--android-cutout-right,env(safe-area-inset-right,0px))))]">
          <div className="flex items-center justify-between h-10 sm:h-11">
            {/* Left: Drawer Hamburger Button & Brand Logo */}
            <div className="flex items-center gap-2 sm:gap-2.5">
              {/* Drawer Open Button */}
              <button
                id="open-nav-drawer-btn"
                type="button"
                onClick={() => setIsDrawerOpen(true)}
                aria-label="Open Navigation Drawer"
                title="Main Menu"
                className="w-9 h-9 rounded-full bg-transparent hover:bg-black/8 dark:hover:bg-white/10 text-[#1f1f1f] dark:text-[#e3e3e3] border-0 shadow-none flex items-center justify-center cursor-pointer transition-all active:scale-95 outline-none shrink-0"
              >
                <Menu className="w-[18px] h-[18px] text-[#1f1f1f] dark:text-[#e3e3e3]" />
              </button>

              {/* Brand Logo with Authentic Elevate Aperture Emblem */}
              <div 
                id="brand-logo"
                className="flex items-center gap-2 sm:gap-2.5 cursor-pointer select-none group"
                onClick={() => handleNavClick('home')}
              >
                <div className="w-9.5 h-9.5 sm:w-10 sm:h-10 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <img 
                    src={APP_BRAND.logoUrl} 
                    alt={APP_BRAND.name} 
                    className="w-full h-full object-contain dark:brightness-125 rounded-lg"
                  />
                </div>
                <div className="flex flex-col justify-center">
                  <span className="font-black text-base sm:text-lg text-[#0b57d0] dark:text-[#a8c7fa] tracking-tight leading-tight">
                    {APP_BRAND.name}
                  </span>
                  {activeInstituteName && !APP_BRAND.isWhiteLabel && activeInstituteName !== 'Elevate Primary Institute (Sanju)' && activeInstituteName !== 'Elevate' && (
                    <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 truncate max-w-[130px] sm:max-w-[180px] leading-tight">
                      {activeInstituteName}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Center: Desktop Segmented Navigation (Home, Batches, Tests, Analytics) - Transparent Plain to Header Background */}
            <div className="hidden md:flex items-center space-x-1 p-0.5 bg-transparent border-none shadow-none">
              <button
                type="button"
                id="header-nav-home"
                onClick={() => handleNavClick('home')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all flex items-center space-x-1.5 border-none outline-none cursor-pointer active:scale-95 ${
                  activeTab === 'home'
                    ? 'bg-[#0b57d0] text-white shadow-xs'
                    : 'bg-transparent text-[#5e5e5e] dark:text-[#9aa0a6] hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <Home className="w-3.5 h-3.5" />
                <span>Home</span>
              </button>

              <button
                type="button"
                id="header-nav-batches"
                onClick={() => handleNavClick('batches')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all flex items-center space-x-1.5 border-none outline-none cursor-pointer active:scale-95 ${
                  activeTab === 'batches'
                    ? 'bg-[#0b57d0] text-white shadow-xs'
                    : 'bg-transparent text-[#5e5e5e] dark:text-[#9aa0a6] hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Batches</span>
              </button>

              <button
                type="button"
                id="header-nav-tests"
                onClick={() => handleNavClick('tests')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all flex items-center space-x-1.5 border-none outline-none cursor-pointer active:scale-95 ${
                  activeTab === 'tests' || activeTab === 'results' || activeTab === 'create' || activeTab === 'custom-builder'
                    ? 'bg-[#0b57d0] text-white shadow-xs'
                    : 'bg-transparent text-[#5e5e5e] dark:text-[#9aa0a6] hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Test Library</span>
              </button>

              <button
                type="button"
                id="header-nav-analytics"
                onClick={() => handleNavClick('analytics')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all flex items-center space-x-1.5 border-none outline-none cursor-pointer active:scale-95 ${
                  activeTab === 'analytics'
                    ? 'bg-[#0b57d0] text-white shadow-xs'
                    : 'bg-transparent text-[#5e5e5e] dark:text-[#9aa0a6] hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3] hover:bg-black/5 dark:hover:bg-white/5'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Analytics</span>
              </button>
            </div>

            {/* Right Controls: Master Console, Chatbot & Google Login/Profile */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              {/* Live Class Indicator Pill (hidden on Home since Home already shows the Live Class banner) */}
              {liveClasses.length > 0 && activeTab !== 'home' && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveLiveClassId(liveClasses[0].id);
                    setIsLiveClassMinimized(false);
                    handleNavClick('home');
                  }}
                  title={`Join Live Class: ${liveClasses[0].title}`}
                  className="h-9 px-3 rounded-full bg-red-600 hover:bg-red-700 text-white border-0 shadow-sm flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0 font-extrabold text-xs outline-none select-none"
                >
                  <Radio className="w-3.5 h-3.5 animate-pulse shrink-0" />
                  <span>LIVE</span>
                </button>
              )}

              {/* Master Console Button (Exclusively for sanju3456k@gmail.com) */}
              {isMaster && (
                <button
                  id="header-master-console-btn"
                  type="button"
                  onClick={() => handleNavClick('master-console')}
                  title={`Open Academic Master Console (${APP_BRAND.ownerEmail})`}
                  className="h-9 px-3 rounded-full bg-orange-500 hover:bg-orange-600 dark:bg-orange-500 dark:hover:bg-orange-600 text-white border-0 shadow-[0_2px_6px_rgba(249,115,22,0.35)] flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0 font-bold text-[13px] outline-none select-none"
                >
                  <Crown className="w-4 h-4 text-white fill-white shrink-0" />
                  <span className="hidden sm:inline">Master Console</span>
                </button>
              )}

              {/* Notification Button (Desktop Right-Side Tab / Mobile Full View) */}
              <div className="relative">
                <button
                  id="header-notifications-ring-btn"
                  type="button"
                  onClick={() => {
                    if (onOpenNotifications) {
                      onOpenNotifications();
                    } else {
                      handleNavClick('notifications');
                    }
                  }}
                  title="Notifications & Updates"
                  aria-label="Notifications & Updates"
                  className={`relative w-9 h-9 rounded-full bg-transparent hover:bg-black/8 dark:hover:bg-white/10 ${
                    activeTab === 'notifications' || isDesktopNotificationsOpen
                      ? 'text-[#0b57d0] dark:text-[#a8c7fa] bg-black/5 dark:bg-white/5'
                      : 'text-[#444746] dark:text-[#c4c7c5] hover:text-[#0b57d0] dark:hover:text-[#a8c7fa]'
                  } border-0 shadow-none flex items-center justify-center cursor-pointer transition-all active:scale-95 outline-none shrink-0`}
                >
                  <Bell className="w-[18px] h-[18px]" />
                  {unreadCount > 0 && activeTab !== 'notifications' && !isDesktopNotificationsOpen && (
                    <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-rose-500 text-white font-mono text-[9px] font-bold flex items-center justify-center shadow-xs tabular-nums leading-none pointer-events-none">
                      {unreadCount}
                    </span>
                  )}
                </button>
              </div>

              {/* Bot Icon Button */}
              {(isMaster || studentFeatureAccess?.enableThetaAiChatbot) && (
                <button
                  id="header-chatbot-icon-btn"
                  type="button"
                  onClick={() => handleNavClick('chatbot')}
                  title="Open Theta AI"
                  className="w-9 h-9 rounded-full bg-transparent hover:bg-black/8 dark:hover:bg-white/10 text-[#0b57d0] dark:text-[#a8c7fa] border-0 shadow-none flex items-center justify-center cursor-pointer transition-all active:scale-95 outline-none shrink-0"
                >
                  <Bot className={`w-[18px] h-[18px] ${activeTab === 'chatbot' ? 'text-[#0b57d0] dark:text-[#a8c7fa]' : 'text-[#444746] dark:text-[#c4c7c5]'}`} />
                </button>
              )}

              {/* Google Sign-In / Account Profile Trigger */}
              {displayUser ? (
                <div className="relative">
                  <button
                    id="profile-dropdown-trigger"
                    type="button"
                    onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
                    title={displayUser.displayName || displayUser.email || "Account Profile"}
                    className="w-9 h-9 rounded-full bg-transparent hover:bg-black/8 dark:hover:bg-white/10 text-[#1f1f1f] dark:text-[#e3e3e3] font-bold text-xs flex items-center justify-center border-0 shadow-none ring-0 outline-none transition-all active:scale-95 cursor-pointer overflow-hidden shrink-0"
                  >
                    {displayUser.photoURL && displayUser.photoURL.trim() ? (
                      <img 
                        src={displayUser.photoURL} 
                        alt={displayUser.displayName || "User"} 
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="uppercase text-xs font-black">
                        {(displayUser.displayName || displayUser.email || 'U')[0]}
                      </span>
                    )}
                  </button>

                  {/* Account Profile Dropdown Menu & Click-Outside Backdrop */}
                  <AnimatePresence>
                    {isProfileMenuOpen && (
                      <>
                        <motion.div 
                          variants={androidBackdropVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          transition={androidFastTransition}
                          style={gpuAcceleratedStyle}
                          className="fixed inset-0 z-40 bg-transparent"
                          onClick={() => setIsProfileMenuOpen(false)}
                        />
                        <motion.div 
                          variants={androidDropdownVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          transition={androidFastTransition}
                          style={gpuAcceleratedStyle}
                          className={`absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] ${APP_STYLES.card.base} overflow-hidden pt-0 pb-2.5 z-50`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="px-4 py-3.5 bg-slate-100/90 dark:bg-[#16181d] flex items-center gap-3 border-b border-slate-200/80 dark:border-zinc-800">
                            <div className="w-10 h-10 rounded-full bg-[#0b57d0] text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-xs border-0 ring-2 ring-white/60 dark:ring-zinc-700 overflow-hidden">
                              {displayUser.photoURL && displayUser.photoURL.trim() ? (
                                <img src={displayUser.photoURL} alt="Avatar" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              ) : (
                                <span className="uppercase font-black text-sm">{(displayUser.displayName || displayUser.email || 'U')[0]}</span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-extrabold text-slate-900 dark:text-zinc-100 truncate">
                                {displayUser.displayName || 'Google Account'}
                              </p>
                              <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400 truncate">
                                {displayUser.email || 'Cloud Synced'}
                              </p>
                            </div>
                          </div>

                      <div className="p-2 space-y-1">
                        {isMaster && (
                          <div className="flex items-center justify-between px-3 py-2 text-xs font-bold rounded-full bg-amber-100/80 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border border-amber-500/30">
                            <div className="flex items-center gap-2">
                              <Crown className="w-4 h-4 shrink-0 text-amber-500 fill-amber-500" />
                              <span>Academic Enterprise Head</span>
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 font-black">MASTER</span>
                          </div>
                        )}

                        <div className="flex items-center justify-between px-3 py-2 text-xs font-medium rounded-full bg-[#d3e3fd]/60 dark:bg-[#004a77]/40 text-[#041e49] dark:text-[#c2e7ff]">
                          <div className="flex items-center gap-2">
                            <Cloud className="w-4 h-4 shrink-0 text-[#0b57d0] dark:text-[#a8c7fa]" />
                            <span>Google Cloud Sync</span>
                          </div>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#0b57d0] text-white font-bold">CONNECTED</span>
                        </div>

                        {onSwitchInstitute && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsProfileMenuOpen(false);
                              onSwitchInstitute();
                            }}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#1f1f1f]/8 dark:hover:bg-[#e3e3e3]/8 rounded-full transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              <Building2 className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa]" />
                              <span>Switch Institute</span>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6]" />
                          </button>
                        )}

                        {onOpenSettings && (
                          <button
                            id="profile-settings-btn"
                            onClick={() => {
                              setIsProfileMenuOpen(false);
                              onOpenSettings();
                            }}
                            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#1f1f1f]/8 dark:hover:bg-[#e3e3e3]/8 rounded-full transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              <Sliders className="w-4 h-4 text-[#5e5e5e] dark:text-[#9aa0a6]" />
                              <span>Settings & Storage</span>
                              {hasAndroidAppUpdate && (
                                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49]">
                                  UPDATE
                                </span>
                              )}
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6]" />
                          </button>
                        )}

                        <button
                          id="profile-signout-btn"
                          onClick={() => {
                            setIsProfileMenuOpen(false);
                            onSignOut();
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-full transition-colors cursor-pointer"
                        >
                          <LogOut className="w-4 h-4 shrink-0" />
                          <span>Sign Out</span>
                        </button>
                      </div>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
                </div>
              ) : (isGuestModeFlag || Boolean(guestName)) ? (
                /* Guest Mode: Guest Profile Avatar + Pop-up with Name & Sign in with Google */
                <div className="relative flex items-center gap-1 shrink-0">
                  <button
                    id="guest-profile-dropdown-trigger"
                    type="button"
                    onClick={() => {
                      setGuestName(getGuestDisplayName());
                      setIsEditingGuestName(false);
                      setIsProfileMenuOpen(!isProfileMenuOpen);
                    }}
                    title={`Guest: ${guestName || 'Guest Learner'}`}
                    aria-label="Guest Profile"
                    className="w-9 h-9 rounded-full bg-white hover:bg-slate-50 dark:bg-[#1e2024] dark:hover:bg-[#282a30] text-[#0b57d0] dark:text-[#a8c7fa] font-black text-xs flex items-center justify-center border-0 ring-0 shadow-xs outline-none transition-all active:scale-95 cursor-pointer shrink-0 relative"
                  >
                    {guestName ? (
                      <span className="uppercase text-xs font-black">{guestName.charAt(0)}</span>
                    ) : (
                      <UserIcon className="w-4 h-4" />
                    )}
                    <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#0b0c10]" />
                  </button>

                  <AnimatePresence>
                    {isProfileMenuOpen && (
                      <>
                        <motion.div
                          variants={androidBackdropVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          transition={androidFastTransition}
                          style={gpuAcceleratedStyle}
                          className="fixed inset-0 z-40 bg-transparent"
                          onClick={() => setIsProfileMenuOpen(false)}
                        />
                        <motion.div
                          id="guest-profile-popover"
                          variants={androidDropdownVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          transition={androidFastTransition}
                          style={gpuAcceleratedStyle}
                          className={`absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-1.5rem)] ${APP_STYLES.card.base} overflow-hidden pt-0 pb-2.5 z-50`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="px-4 py-3.5 bg-slate-100/90 dark:bg-[#16181d] flex items-center gap-3 border-b border-slate-200/80 dark:border-zinc-800">
                            <div className="w-10 h-10 rounded-full bg-[#0b57d0] dark:bg-[#004a77] text-white dark:text-[#c2e7ff] font-black text-sm flex items-center justify-center shrink-0 shadow-xs ring-2 ring-white/60 dark:ring-zinc-700">
                              {guestName ? (
                                <span className="uppercase">{guestName.charAt(0)}</span>
                              ) : (
                                <UserCheck className="w-5 h-5" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              {isEditingGuestName ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const cleaned = guestNameDraft.trim();
                                    if (cleaned.length >= 2) {
                                      const saved = setGuestDisplayName(cleaned);
                                      setGuestName(saved);
                                      setIsEditingGuestName(false);
                                    }
                                  }}
                                  className="flex items-center gap-1.5"
                                >
                                  <input
                                    type="text"
                                    value={guestNameDraft}
                                    onChange={(e) => setGuestNameDraft(e.target.value)}
                                    minLength={2}
                                    maxLength={80}
                                    autoFocus
                                    className="w-full px-2 py-1 text-xs rounded-lg bg-white dark:bg-zinc-800 border border-slate-300 dark:border-zinc-600 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-[#0b57d0]"
                                  />
                                  <button
                                    type="submit"
                                    className="px-2 py-1 rounded-lg bg-[#0b57d0] text-white text-[10px] font-bold border-0 cursor-pointer shrink-0"
                                  >
                                    Save
                                  </button>
                                </form>
                              ) : (
                                <div className="flex items-center justify-between gap-1.5">
                                  <p className="text-xs font-extrabold text-slate-900 dark:text-zinc-100 truncate">
                                    {guestName || 'Guest Learner'}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setGuestNameDraft(guestName || '');
                                      setIsEditingGuestName(true);
                                    }}
                                    title="Edit Guest Name"
                                    className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 text-slate-500 dark:text-zinc-400 border-0 bg-transparent cursor-pointer shrink-0"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                                  Guest Mode
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="p-2 space-y-1.5">
                            <button
                              id="guest-popover-google-signin-btn"
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                onSignIn();
                              }}
                              disabled={isAuthLoading}
                              className="w-full py-2.5 px-3.5 rounded-full bg-white dark:bg-[#282a30] hover:bg-slate-50 dark:hover:bg-[#32353c] text-[#1f1f1f] dark:text-[#e3e3e3] border border-slate-200/90 dark:border-zinc-700/80 shadow-xs flex items-center justify-center gap-2 text-xs font-bold cursor-pointer transition-all active:scale-95 disabled:opacity-50 outline-none"
                            >
                              <GoogleLogoIcon />
                              <span>Sign in with Google</span>
                            </button>

                            {onSwitchInstitute && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsProfileMenuOpen(false);
                                  onSwitchInstitute();
                                }}
                                className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#1f1f1f]/8 dark:hover:bg-[#e3e3e3]/8 rounded-full transition-colors cursor-pointer bg-transparent border-0"
                              >
                                <div className="flex items-center gap-2">
                                  <Building2 className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa]" />
                                  <span>Switch Institute</span>
                                </div>
                                <ChevronRight className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6]" />
                              </button>
                            )}

                            {onOpenSettings && (
                              <button
                                id="guest-profile-settings-btn"
                                type="button"
                                onClick={() => {
                                  setIsProfileMenuOpen(false);
                                  onOpenSettings();
                                }}
                                className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#1f1f1f]/8 dark:hover:bg-[#e3e3e3]/8 rounded-full transition-colors cursor-pointer bg-transparent border-0"
                              >
                                <div className="flex items-center gap-2">
                                  <Sliders className="w-4 h-4 text-[#5e5e5e] dark:text-[#9aa0a6]" />
                                  <span>Settings & Storage</span>
                                  {hasAndroidAppUpdate && (
                                    <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49]">
                                      UPDATE
                                    </span>
                                  )}
                                </div>
                                <ChevronRight className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6]" />
                              </button>
                            )}
                          </div>
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                /* Unauthenticated (non-guest): Switch Institute + Google Icon + "Sign In" Button */
                <div className="flex items-center gap-1 shrink-0">
                  {onSwitchInstitute && (
                    <button
                      type="button"
                      onClick={onSwitchInstitute}
                      title="Switch Institute"
                      className="h-9 px-2.5 rounded-full bg-transparent hover:bg-black/8 dark:hover:bg-white/10 border-0 text-[#5e5e5e] dark:text-[#9aa0a6] hover:text-[#1f1f1f] dark:hover:text-[#e3e3e3] font-semibold text-xs flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0 outline-none"
                    >
                      <Building2 className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                      <span className="hidden sm:inline">Switch</span>
                    </button>
                  )}
                  <button
                    id="header-google-login-btn"
                    type="button"
                    onClick={onSignIn}
                    disabled={isAuthLoading}
                    title="Sign in with Google"
                    className="h-9 px-3.5 sm:px-4 rounded-full bg-transparent hover:bg-black/8 dark:hover:bg-white/10 border-0 text-[#1f1f1f] dark:text-[#e3e3e3] font-bold text-xs sm:text-sm shadow-none flex items-center gap-2 transition-all active:scale-95 cursor-pointer disabled:opacity-50 shrink-0 outline-none"
                  >
                    <GoogleLogoIcon />
                    <span>Sign In</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* TOP-LEFT SIDE DRAWER PANEL matching test runner/solution question palette drawer motion */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {isDrawerOpen && (
            <motion.div 
              variants={androidBackdropVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              style={gpuAcceleratedStyle}
              className="fixed inset-0 bg-black/40 z-50 flex justify-start select-none cursor-pointer"
              onClick={(e) => {
                if (e.target === e.currentTarget) toggleDrawer(false);
              }}
            >
              {/* Navigation Drawer Panel matching test runner/solution palette drawer motion */}
              <motion.div 
                variants={androidDrawerLeftVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                style={gpuTransformStyle}
                className="bg-white dark:bg-[#1e2024] w-[88vw] max-w-[320px] sm:max-w-sm h-full flex flex-col justify-between shadow-2xl rounded-r-[24px] overflow-hidden touch-pan-y cursor-default drawer-panel relative z-10 text-[#1f1f1f] dark:text-[#e3e3e3] border-0 ring-0 landscape:pl-[calc(max(0.5rem,var(--android-cutout-left,env(safe-area-inset-left,0px))))]"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Drawer Top Drag Indicator & Header */}
                <div className="p-4 sm:p-5 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.6rem)] bg-white dark:bg-[#1e2024] flex items-center justify-between shrink-0 rounded-tr-[24px] border-b border-slate-100 dark:border-zinc-800/80">
                  <div className="flex items-center gap-2.5">
                    <div className="w-11 h-11 flex items-center justify-center shrink-0">
                      <img 
                        src={APP_BRAND.logoUrl} 
                        alt={APP_BRAND.name} 
                        className="w-full h-full object-contain dark:brightness-125 rounded-xl"
                      />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-black text-base text-[#0b57d0] dark:text-[#a8c7fa] tracking-tight">
                          {APP_BRAND.name}
                        </span>
                      </div>
                    </div>
                  </div>
                  <md-icon-button
                    id="close-nav-drawer-btn"
                    onClick={() => toggleDrawer(false)}
                    title="Back"
                  >
                    <ArrowLeft className="w-5 h-5 text-[#1f1f1f] dark:text-[#e3e3e3]" />
                  </md-icon-button>
                </div>

                {/* Drawer Body Items */}
                <div className="p-4 pb-8 space-y-4 overflow-y-auto flex-1 overscroll-contain bg-white dark:bg-[#1e2024]">
                  {/* Primary Views Section */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-[#5e5e5e] dark:text-[#9aa0a6] uppercase tracking-wider px-3 mb-1">
                      Main Navigation
                    </div>

                    <button
                      id="drawer-item-home"
                      onClick={() => handleNavClick('home')}
                      className={`${activeTab === 'home' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                    >
                      <md-ripple />
                      <div className="flex items-center gap-3">
                        <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                          activeTab === 'home'
                            ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                            : 'text-[#444746] dark:text-[#c4c7c5]'
                        }`}>
                          <HomeDashboardIcon className="w-5 h-5 stroke-[2.2]" />
                        </div>
                        <span className="text-[17px] font-semibold">Home Dashboard</span>
                      </div>
                      <ChevronRight className="w-4 h-4 opacity-70" />
                    </button>

                    {(isMaster || studentFeatureAccess?.enableNotesStudio) && (
                      <button
                        id="drawer-item-notes-studio"
                        onClick={() => handleNavClick('notes-repository')}
                        className={`${(activeTab === 'notes-repository' || activeTab === 'html-notes') ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                      >
                        <md-ripple />
                        <div className="flex items-center gap-3">
                          <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                            (activeTab === 'notes-repository' || activeTab === 'html-notes')
                              ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                              : 'text-[#444746] dark:text-[#c4c7c5]'
                          }`}>
                            <FileText className="w-5 h-5 stroke-[2.2]" />
                          </div>
                          <div className="flex flex-col items-start text-left leading-tight">
                            <span className="font-semibold text-[17px]">Notes Studio</span>
                            <span className={`text-[11px] font-medium ${(activeTab === 'notes-repository' || activeTab === 'html-notes') ? 'text-[#041e49]/80 dark:text-[#c2e7ff]/80' : 'text-[#5e5e5e] dark:text-[#9aa0a6]'}`}>
                              Study Notes & HTML Studio
                            </span>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 opacity-70" />
                      </button>
                    )}

                    {(isMaster || studentFeatureAccess?.enableThetaAiChatbot) && (
                      <button
                        id="drawer-item-chatbot"
                        onClick={() => handleNavClick('chatbot')}
                        className={`${activeTab === 'chatbot' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                      >
                        <md-ripple />
                        <div className="flex items-center gap-3">
                          <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                            activeTab === 'chatbot'
                              ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                              : 'text-[#444746] dark:text-[#c4c7c5]'
                          }`}>
                            <Bot className="w-5 h-5 stroke-[2.2]" />
                          </div>
                          <div className="flex flex-col items-start text-left leading-tight">
                            <span className="font-semibold text-[17px]">
                              Theta
                            </span>
                            <span className={`text-[11px] font-medium ${activeTab === 'chatbot' ? 'text-[#041e49]/80 dark:text-[#c2e7ff]/80' : 'text-[#5e5e5e] dark:text-[#9aa0a6]'}`}>
                              powered by Gemini
                            </span>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 opacity-70" />
                      </button>
                    )}
                  </div>

                  {/* Create Test & Studio Suite */}
                  {(isMaster || studentFeatureAccess?.enableTestCreatorStudio || studentFeatureAccess?.enableCustomTestBuilder || studentFeatureAccess?.enableOmrPrintStudio) && (
                    <>
                      <md-divider class="my-2 opacity-50" />
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-bold text-[#5e5e5e] dark:text-[#9aa0a6] uppercase tracking-wider px-3 mb-1">
                          Test Creators & Studio
                        </div>

                        {(isMaster || studentFeatureAccess?.enableTestCreatorStudio) && (
                          <button
                            id="drawer-item-create"
                            onClick={() => {
                              if (onCreateNewTest) onCreateNewTest();
                              handleNavClick('create');
                            }}
                            className={`${activeTab === 'create' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                          >
                            <md-ripple />
                            <div className="flex items-center gap-3">
                              <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                                activeTab === 'create'
                                  ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                                  : 'text-[#444746] dark:text-[#c4c7c5]'
                              }`}>
                                <PlusCircle className="w-5 h-5 stroke-[2.2]" />
                              </div>
                              <span className="text-[17px] font-semibold">Test Creator Studio</span>
                            </div>
                            <ChevronRight className="w-4 h-4 opacity-70" />
                          </button>
                        )}

                        {(isMaster || studentFeatureAccess?.enableCustomTestBuilder) && (
                          <button
                            id="drawer-item-custom-builder"
                            onClick={() => handleNavClick('custom-builder')}
                            className={`${activeTab === 'custom-builder' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                          >
                            <md-ripple />
                            <div className="flex items-center gap-3">
                              <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                                activeTab === 'custom-builder'
                                  ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                                  : 'text-[#444746] dark:text-[#c4c7c5]'
                              }`}>
                                <SlidersHorizontal className="w-5 h-5 stroke-[2.2]" />
                              </div>
                              <span className="text-[17px] font-semibold">Custom Test Builder</span>
                            </div>
                            <ChevronRight className="w-4 h-4 opacity-70" />
                          </button>
                        )}

                        {(isMaster || studentFeatureAccess?.enableOmrPrintStudio) && (
                          <button
                            id="drawer-item-bulk-print"
                            onClick={() => handleNavClick('bulk-print')}
                            className={`${activeTab === 'bulk-print' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                          >
                            <md-ripple />
                            <div className="flex items-center gap-3">
                              <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                                activeTab === 'bulk-print'
                                  ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                                  : 'text-[#444746] dark:text-[#c4c7c5]'
                              }`}>
                                <Printer className="w-5 h-5 stroke-[2.2]" />
                              </div>
                              <span className="text-[17px] font-semibold">OMR and Print Studio</span>
                            </div>
                            <ChevronRight className="w-4 h-4 opacity-70" />
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {/* Master Enterprise Console Section (Only for sanju3456k@gmail.com) */}
                  {isMaster && (
                    <>
                      <md-divider class="my-2 opacity-50" />
                      <div className="space-y-1.5 pt-1">
                        <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider px-3 mb-1 flex items-center gap-1.5">
                          <Crown className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                          <span>Enterprise Head</span>
                        </div>

                        <button
                          id="drawer-item-master-console"
                          onClick={() => handleNavClick('master-console')}
                          className={`${activeTab === 'master-console' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                        >
                          <md-ripple />
                          <div className="flex items-center gap-3">
                            <div className={`w-7 h-7 flex items-center justify-center shrink-0 bg-transparent ${
                              activeTab === 'master-console'
                                ? 'text-amber-500'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}>
                              <Crown className="w-5 h-5 fill-current stroke-[2.2]" />
                            </div>
                            <div className="flex flex-col items-start text-left leading-tight">
                              <span className="text-[17px] font-semibold text-amber-900 dark:text-amber-200">
                                Master Console
                              </span>
                              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                Adaptive Remedial Engine
                              </span>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 opacity-70" />
                        </button>

                        <button
                          id="drawer-item-live-classes"
                          onClick={() => handleNavClick('live-classes')}
                          className={`${activeTab === 'live-classes' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                        >
                          <md-ripple />
                          <div className="flex items-center gap-3">
                            <div className="w-7 h-7 flex items-center justify-center shrink-0 bg-transparent text-red-500">
                              <Radio className="w-5 h-5 animate-pulse stroke-[2.2]" />
                            </div>
                            <div className="flex flex-col items-start text-left leading-tight">
                              <span className="text-[17px] font-semibold text-[#1f1f1f] dark:text-[#e3e3e3]">
                                Live Classes
                              </span>
                              <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
                                {liveClasses.length > 0 ? `${liveClasses.length} Live Now • Manage Streams` : 'Go Live & Manage Streams'}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {liveClasses.length > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold uppercase tracking-wide">
                                LIVE
                              </span>
                            )}
                            <ChevronRight className="w-4 h-4 opacity-70" />
                          </div>
                        </button>

                        <button
                          id="drawer-item-create-post"
                          onClick={() => {
                            try {
                              if (typeof window !== 'undefined' && window.history.state?.mockmc_layer === 'navbar_drawer') {
                                window.history.replaceState({ mockmc_view: 'broadcast-post' }, '');
                              }
                            } catch {}
                            if (onOpenCreatePost) {
                              onOpenCreatePost();
                            } else {
                              setActiveTab('broadcast-post');
                            }
                            toggleDrawer(false);
                          }}
                          className={`${activeTab === 'broadcast-post' ? APP_STYLES.nav.itemActive : APP_STYLES.nav.item} relative overflow-hidden`}
                        >
                          <md-ripple />
                          <div className="flex items-center gap-3">
                            <div className="w-7 h-7 flex items-center justify-center shrink-0 bg-transparent text-amber-600 dark:text-amber-400">
                              <Megaphone className="w-5 h-5 stroke-[2.2]" />
                            </div>
                            <div className="flex flex-col items-start text-left leading-tight">
                              <span className="text-[17px] font-semibold text-amber-900 dark:text-amber-200">
                                Broadcast Post
                              </span>
                              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                Publish updates & notices
                              </span>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 opacity-70" />
                        </button>
                      </div>
                    </>
                  )}

                  <md-divider class="my-2 opacity-50" />

                  {/* Settings & Offline Mode Section */}
                  {onOpenSettings && (
                    <div className="space-y-1.5 pt-1">
                      <div className="text-[11px] font-bold text-[#5e5e5e] dark:text-[#9aa0a6] uppercase tracking-wider px-3 mb-1">
                        System & Storage
                      </div>

                      <button
                        id="drawer-item-settings"
                        onClick={() => {
                          try {
                            if (typeof window !== 'undefined' && window.history.state?.mockmc_layer === 'navbar_drawer') {
                              window.history.replaceState({ mockmc_view: 'settings' }, '');
                            }
                          } catch {}
                          onOpenSettings();
                          toggleDrawer(false);
                        }}
                        className="w-full flex items-center justify-between p-3.5 rounded-full text-[17px] font-semibold transition-all cursor-pointer bg-transparent text-[#444746] dark:text-[#c4c7c5] hover:bg-[#1f1f1f]/8 dark:hover:bg-[#e3e3e3]/8 group relative overflow-hidden"
                      >
                        <md-ripple />
                        <div className="flex items-center gap-3">
                          <div className="w-7 h-7 flex items-center justify-center shrink-0 bg-transparent text-emerald-600 dark:text-emerald-400 group-hover:scale-105 transition-transform">
                            <Sliders className="w-5 h-5 stroke-[2.2]" />
                          </div>
                          <div className="flex flex-col items-start text-left">
                            <span className="flex items-center gap-1.5 text-[17px] font-semibold text-[#1f1f1f] dark:text-[#e3e3e3]">
                              Settings & Storage
                              {hasAndroidAppUpdate && (
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49]">
                                  UPDATE
                                </span>
                              )}
                              {isOfflineLocalOnlyMode() && (
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-[#c4eed0] text-[#072711] dark:bg-[#0f5223] dark:text-[#c4eed0]">
                                  OFFLINE
                                </span>
                              )}
                            </span>
                            <span className="text-[11px] font-normal text-[#5e5e5e] dark:text-[#9aa0a6]">
                              Offline mode, cloud backup, display scale
                            </span>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 opacity-70" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Guest Mode: Google Sign In in Drawer */}
                {!currentUser && (
                  <div className="p-4 bg-slate-50 dark:bg-[#141619] border-t border-slate-100 dark:border-zinc-800/80 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        toggleDrawer(false);
                        onSignIn();
                      }}
                      className="w-full py-2.5 px-4 rounded-full bg-white dark:bg-[#282a30] hover:bg-slate-100 dark:hover:bg-[#32353c] text-[#1f1f1f] dark:text-[#e3e3e3] border border-[#e1e3e1] dark:border-[#44474f]/50 shadow-xs flex items-center justify-center gap-2.5 text-xs font-bold cursor-pointer transition-all active:scale-95 outline-none"
                    >
                      <GoogleLogoIcon />
                      <span>Sign In with Google</span>
                    </button>
                  </div>
                )}

                {/* Drawer Bottom Bar: Theme Switcher */}
                <div className="p-4 bg-white dark:bg-[#1e2024] flex items-center justify-between text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] shrink-0 border-t border-slate-100 dark:border-zinc-800/80 rounded-br-[24px]">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[#0b57d0] dark:text-[#a8c7fa] font-black">Elevate</span>
                    <span className="text-[10px] text-[#5e5e5e] dark:text-[#9aa0a6]">v{GENERATED_ELEVATE_APK_META.apkVersion || '1.1'}</span>
                  </div>
                  <button
                    id="drawer-theme-toggle-btn"
                    type="button"
                    onClick={onToggleTheme}
                    className="px-3.5 py-1.5 rounded-full flex items-center gap-2 text-xs font-semibold bg-white dark:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] border border-[#e1e3e1] dark:border-[#44474f]/50 shadow-xs hover:bg-[#f0f4f9] dark:hover:bg-[#32353c] active:scale-95 transition-all cursor-pointer relative overflow-hidden"
                  >
                    <md-ripple />
                    {isDarkMode ? (
                      <Sun className="w-4 h-4 text-amber-400 fill-amber-400 shrink-0" />
                    ) : (
                      <Moon className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] fill-[#0b57d0]/20 shrink-0" />
                    )}
                    <span>{isDarkMode ? 'Light Mode' : 'Dark Mode'}</span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  );
};
