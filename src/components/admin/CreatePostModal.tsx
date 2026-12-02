import React, { useState, useRef } from 'react';
import {
  Megaphone,
  ChevronLeft,
  Image as ImageIcon,
  Trash2,
  Send,
  Loader2,
  Users,
  Sparkles,
  Link2,
  Bell,
  CheckCircle2,
  Palette,
  Check,
  Clock,
  Calendar,
  BookOpen,
  Upload,
} from 'lucide-react';
import { useApp } from '../../lms/LmsContext';
import { compressImageToDataUrl } from '../../lib/diagramPresets';
import { PLAIN_BANNER_TEMPLATES } from '../../lib/bannerTemplates';
import type { Announcement, Batch } from '../../lms/types';
import { DEFAULT_HIGH_RES_BANNER } from '../lms/batches/BatchThumbnailPicker';

const THEME_OPTIONS = [
  { id: 'yellow', label: 'Plain Yellow', bg: 'bg-[#fbc404]', swatch: 'from-[#ffd000] to-[#fbc404]' },
  { id: 'orange', label: 'Sunset Orange', bg: 'bg-orange-500', swatch: 'from-orange-500 to-amber-500' },
  { id: 'blue', label: 'Ocean Blue', bg: 'bg-blue-500', swatch: 'from-blue-500 to-indigo-500' },
  { id: 'green', label: 'Emerald Green', bg: 'bg-emerald-500', swatch: 'from-emerald-500 to-teal-500' },
  { id: 'purple', label: 'Royal Purple', bg: 'bg-purple-500', swatch: 'from-purple-500 to-fuchsia-500' },
  { id: 'rose', label: 'Blossom Rose', bg: 'bg-rose-500', swatch: 'from-rose-500 to-pink-500' },
  { id: 'slate', label: 'Slate Minimal', bg: 'bg-slate-600', swatch: 'from-slate-600 to-zinc-700' },
] as const;

interface CreatePostModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser?: any;
  defaultBatchId?: string;
}

export const CreatePostModal: React.FC<CreatePostModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  defaultBatchId,
}) => {
  const { batches, addAnnouncement } = useApp();

  const [postMode, setPostMode] = useState<'banner' | 'broadcast_batch' | 'notification'>('banner');
  const [themeColor, setThemeColor] = useState<'yellow' | 'orange' | 'blue' | 'green' | 'purple' | 'rose' | 'slate'>('yellow');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState<string>(defaultBatchId || '');
  const [imageUrl, setImageUrl] = useState('');
  const [isCompressing, setIsCompressing] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlInputVal, setUrlInputVal] = useState('');
  const [durationMode, setDurationMode] = useState<'permanent' | '1h' | '6h' | '12h' | '24h' | '3d' | '7d' | 'custom'>('permanent');
  const [customExpiryDate, setCustomExpiryDate] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const processImageFile = async (file: File | undefined | null) => {
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      alert('Please select a valid image file (PNG, JPG, WebP).');
      return;
    }

    try {
      setIsCompressing(true);
      // High-fidelity compression preserving full 1200x500px banner resolution
      const compressedDataUrl = await compressImageToDataUrl(file, 1200, 0.88);
      setImageUrl(compressedDataUrl);
    } catch (err) {
      console.error('Image compression failed:', err);
      const reader = new FileReader();
      reader.onload = (event) => {
        if (event.target?.result) {
          setImageUrl(event.target.result as string);
        }
      };
      reader.readAsDataURL(file);
    } finally {
      setIsCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    void processImageFile(e.target.files?.[0]);
  };

  const handleAddUrl = () => {
    if (urlInputVal.trim()) {
      setImageUrl(urlInputVal.trim());
      setUrlInputVal('');
      setShowUrlInput(false);
    }
  };

  const handleSelectBatchForBroadcast = (b: Batch) => {
    setSelectedBatchId(b.id);
    setImageUrl(b.bannerUrl || b.thumbnailUrl || DEFAULT_HIGH_RES_BANNER);
    setTitle(b.title);
    setMessage(b.description || `Explore ${b.title} curriculum, lectures, and mock tests.`);
  };

  const handleRemoveImage = () => {
    setImageUrl('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    const hasImage = Boolean(imageUrl.trim());
    const hasText = Boolean(title.trim() || message.trim());
    if (!hasImage && !hasText) return;

    // Compute banner display duration / auto-expiry timestamp
    let calculatedExpiresAt: number | null = null;
    let durationLabel = 'Permanent';

    const now = Date.now();
    if (durationMode === '1h') {
      calculatedExpiresAt = now + 1 * 60 * 60 * 1000;
      durationLabel = '1 Hour';
    } else if (durationMode === '6h') {
      calculatedExpiresAt = now + 6 * 60 * 60 * 1000;
      durationLabel = '6 Hours';
    } else if (durationMode === '12h') {
      calculatedExpiresAt = now + 12 * 60 * 60 * 1000;
      durationLabel = '12 Hours';
    } else if (durationMode === '24h') {
      calculatedExpiresAt = now + 24 * 60 * 60 * 1000;
      durationLabel = '24 Hours';
    } else if (durationMode === '3d') {
      calculatedExpiresAt = now + 3 * 24 * 60 * 60 * 1000;
      durationLabel = '3 Days';
    } else if (durationMode === '7d') {
      calculatedExpiresAt = now + 7 * 24 * 60 * 60 * 1000;
      durationLabel = '7 Days';
    } else if (durationMode === 'custom' && customExpiryDate) {
      const parsed = new Date(customExpiryDate).getTime();
      if (!isNaN(parsed) && parsed > now) {
        calculatedExpiresAt = parsed;
        durationLabel = `Custom: ${new Date(parsed).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
      }
    }

    const postPayload: Omit<Announcement, 'id'> = {
      title: title.trim(),
      message: message.trim(),
      authorName: currentUser?.displayName || 'Master Academic Head',
      authorRole: 'Master Admin',
      createdAt: Date.now(),
      date: new Date().toISOString(),
      isHeroBanner: postMode === 'banner' || postMode === 'broadcast_batch',
      expiresAt: calculatedExpiresAt,
      durationLabel,
    };

    if (postMode === 'banner') {
      postPayload.themeColor = themeColor;
    }
    if (selectedBatchId) {
      postPayload.batchId = selectedBatchId;
    }
    if (hasImage) {
      postPayload.imageUrl = imageUrl.trim();
    }

    addAnnouncement(postPayload);

    // Reset fields & close
    setTitle('');
    setMessage('');
    setSelectedBatchId(defaultBatchId || '');
    setImageUrl('');
    setShowUrlInput(false);
    setPostMode('banner');
    setThemeColor('yellow');
    setDurationMode('permanent');
    setCustomExpiryDate('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-white dark:bg-[#0b0c10] text-slate-900 dark:text-zinc-100 font-sans antialiased flex flex-col overflow-hidden">
      {/* Minimal Single-Row Header */}
      <header className="w-full shrink-0 z-30 bg-white dark:bg-[#0b0c10] border-b border-slate-100 dark:border-zinc-800/80">
        <div className="max-w-5xl mx-auto w-full px-3.5 sm:px-6 lg:px-8 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] md:pt-3.5 pb-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              id="back-from-broadcast-btn"
              type="button"
              onClick={onClose}
              title="Back"
              aria-label="Back"
              className="p-1.5 -ml-1.5 rounded-full text-slate-900 dark:text-zinc-100 hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0 border-none bg-transparent outline-none"
            >
              <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
            </button>

            <div className="w-8 h-8 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Megaphone className="w-4 h-4 stroke-[2.2]" />
            </div>

            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white leading-tight truncate">
              Broadcast Post
            </h2>
          </div>

          {/* Desktop Top Quick Action */}
          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-full border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-300 transition-colors cursor-pointer bg-transparent"
            >
              Cancel
            </button>
          </div>
        </div>
      </header>

      {/* Responsive 2-Column Studio on Desktop, Clean Vertical Flow on Mobile */}
      <form
        onSubmit={handlePublish}
        className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-6 lg:px-8 py-5 pb-28 sm:pb-12 [webkit-overflow-scrolling:touch]"
        data-scrollable="true"
      >
        <div className="max-w-5xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 items-start">
          {/* Left Column: Post Type, Audience, Duration, Copy */}
          <div className="lg:col-span-7 space-y-5">
            {/* 1. Compact Segmented Post Type */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider block">
                Post Type
              </label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'banner', label: 'Banner', icon: Megaphone, active: 'border-orange-500 bg-orange-500/10 text-orange-700 dark:text-orange-300' },
                  { id: 'broadcast_batch', label: 'Course Batch', icon: BookOpen, active: 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
                  { id: 'notification', label: 'Notification', icon: Bell, active: 'border-[#0b57d0] dark:border-[#a8c7fa] bg-blue-500/10 text-[#0b57d0] dark:text-[#a8c7fa]' },
                ] as const).map((mode) => {
                  const Icon = mode.icon;
                  const isSelected = postMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setPostMode(mode.id);
                        if (mode.id === 'broadcast_batch' && batches.length > 0) {
                          const initial = batches.find((b) => b.id === selectedBatchId) || batches[0];
                          handleSelectBatchForBroadcast(initial);
                        }
                      }}
                      className={`px-3 py-2.5 rounded-2xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                        isSelected
                          ? `${mode.active} shadow-xs`
                          : 'border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/60 text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Course Batch Selector */}
            {postMode === 'broadcast_batch' && (
              <div className="space-y-2 p-3 rounded-2xl bg-emerald-500/5 dark:bg-emerald-950/20 border border-emerald-500/20">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-800 dark:text-zinc-200 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Select Batch</span>
                  </label>
                  <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 truncate max-w-[200px]">
                    {batches.find((b) => b.id === selectedBatchId)?.title || 'None selected'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
                  {batches.map((b) => {
                    const isSelected = selectedBatchId === b.id;
                    const thumb = b.bannerUrl || b.thumbnailUrl || DEFAULT_HIGH_RES_BANNER;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => handleSelectBatchForBroadcast(b)}
                        className={`p-2 rounded-xl flex items-center gap-2.5 text-left border transition-all cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500 bg-white dark:bg-zinc-800 shadow-xs'
                            : 'border-slate-200/80 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 bg-white/60 dark:bg-zinc-900/50'
                        }`}
                      >
                        <img
                          src={thumb}
                          alt={b.title}
                          className="w-12 h-7 object-cover rounded-lg shrink-0"
                        />
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate flex-1">
                          {b.title}
                        </span>
                        {isSelected && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 3. Title & Message */}
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider block">
                  Title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Announcement headline (optional)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 font-medium focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider block">
                  Message
                </label>
                <textarea
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Write announcement details..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 font-medium focus:outline-none focus:ring-2 focus:ring-orange-500 resize-none"
                />
              </div>
            </div>

            {/* 4. Audience & Duration */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider">
                  <Users className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                  <span>Audience</span>
                </label>
                <select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-xs sm:text-sm font-semibold text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <option value="">All Students</option>
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-zinc-400 uppercase tracking-wider">
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Duration</span>
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {([
                    { id: 'permanent', label: 'Always' },
                    { id: '1h', label: '1h' },
                    { id: '6h', label: '6h' },
                    { id: '12h', label: '12h' },
                    { id: '24h', label: '24h' },
                    { id: '3d', label: '3d' },
                    { id: '7d', label: '7d' },
                    { id: 'custom', label: 'Custom' },
                  ] as const).map((item) => {
                    const isSelected = durationMode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setDurationMode(item.id)}
                        className={`px-2.5 py-1.5 rounded-full text-xs font-bold transition cursor-pointer border ${
                          isSelected
                            ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs'
                            : 'bg-slate-50 dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 border-slate-200/80 dark:border-zinc-800 hover:border-amber-400'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {durationMode === 'custom' && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-600 dark:text-zinc-400 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-500" />
                  <span>Expiry Date & Time</span>
                </label>
                <input
                  type="datetime-local"
                  value={customExpiryDate}
                  min={new Date().toISOString().slice(0, 16)}
                  onChange={(e) => setCustomExpiryDate(e.target.value)}
                  className="w-full sm:w-auto px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs font-semibold text-slate-800 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            )}
          </div>

          {/* Right Column (Sticky on Desktop): Always-Available Banner Upload, Preview & Style */}
          <div className="lg:col-span-5 lg:sticky lg:top-0 space-y-4">
            <div className="p-4 rounded-2xl bg-slate-50/80 dark:bg-zinc-900/60 border border-slate-200/70 dark:border-zinc-800/80 space-y-3.5">
              {/* Hidden file input always mounted so Upload / Replace works in every mode */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageFileChange}
                className="hidden"
              />

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-300 uppercase tracking-wider">
                  <ImageIcon className="w-3.5 h-3.5 text-orange-500" />
                  <span>Banner Image (1200×500)</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <button
                    id="broadcast-upload-banner-btn"
                    type="button"
                    disabled={isCompressing}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-7.5 px-3 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#c2e7ff] text-white dark:text-[#041e49] text-[11px] font-bold flex items-center gap-1.5 transition cursor-pointer border-0 active:scale-95 disabled:opacity-50"
                  >
                    <Upload className="w-3 h-3" />
                    <span>{imageUrl ? 'Replace Banner' : 'Upload Banner'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowUrlInput(!showUrlInput)}
                    className="h-7.5 px-2.5 rounded-full bg-white dark:bg-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-700 text-[#0b57d0] dark:text-[#a8c7fa] text-[11px] font-semibold flex items-center gap-1 border border-slate-200 dark:border-zinc-700 cursor-pointer transition"
                  >
                    <Link2 className="w-3 h-3" />
                    <span>{showUrlInput ? 'Hide' : 'URL'}</span>
                  </button>
                </div>
              </div>

              {showUrlInput && (
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={urlInputVal}
                    onChange={(e) => setUrlInputVal(e.target.value)}
                    placeholder="https://example.com/banner.png"
                    className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-1 focus:ring-orange-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddUrl}
                    className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-zinc-800 hover:bg-slate-300 dark:hover:bg-zinc-700 text-xs font-bold text-slate-800 dark:text-white transition-colors border-0 cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
              )}

              {/* Preview / Drag & Drop Upload Box */}
              {imageUrl ? (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void processImageFile(e.dataTransfer.files?.[0]);
                  }}
                  className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-950 w-full aspect-[1200/500]"
                  style={{ aspectRatio: '1200 / 500' }}
                >
                  <img
                    src={imageUrl}
                    alt="Banner preview"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-black/70 hover:bg-red-600 text-white transition-colors shadow-md cursor-pointer border-0"
                    title="Remove banner"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={isCompressing}
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void processImageFile(e.dataTransfer.files?.[0]);
                  }}
                  className="w-full aspect-[1200/500] rounded-2xl border border-dashed border-slate-300 dark:border-zinc-700 hover:border-orange-500 dark:hover:border-orange-400 bg-white/70 dark:bg-zinc-950/60 flex flex-col items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-zinc-400 hover:text-orange-600 dark:hover:text-orange-400 transition-all cursor-pointer p-4"
                  style={{ aspectRatio: '1200 / 500' }}
                >
                  {isCompressing ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
                      <span>Optimizing banner...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-5 h-5" />
                      <span>Click or drop banner image</span>
                    </>
                  )}
                </button>
              )}

              {/* Theme Color & Plain Templates (Banner Mode) */}
              {postMode === 'banner' && (
                <>
                  <div className="pt-2 border-t border-slate-200/70 dark:border-zinc-800/70 flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                      <Palette className="w-3.5 h-3.5 text-amber-500" />
                      <span>Theme</span>
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      {THEME_OPTIONS.map((theme) => {
                        const isSelected = themeColor === theme.id;
                        return (
                          <button
                            key={theme.id}
                            type="button"
                            onClick={() => setThemeColor(theme.id)}
                            title={theme.label}
                            className={`w-6 h-6 rounded-full bg-gradient-to-br ${theme.swatch} flex items-center justify-center text-white transition cursor-pointer border-0 ${
                              isSelected ? 'ring-2 ring-amber-500 ring-offset-2 dark:ring-offset-zinc-900 scale-110' : 'opacity-75 hover:opacity-100'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 dark:border-zinc-800/70 space-y-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-zinc-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>Templates</span>
                    </span>
                    <div className="grid grid-cols-5 gap-2">
                      {PLAIN_BANNER_TEMPLATES.map((tmpl) => {
                        const isSelected = imageUrl === tmpl.dataUrl;
                        return (
                          <button
                            key={tmpl.id}
                            type="button"
                            onClick={() => {
                              if (isSelected) {
                                setImageUrl('');
                              } else {
                                setImageUrl(tmpl.dataUrl);
                                setThemeColor(tmpl.themeColor);
                              }
                            }}
                            title={tmpl.name}
                            className={`p-1 rounded-xl transition cursor-pointer border ${
                              isSelected
                                ? 'border-orange-500 bg-white dark:bg-zinc-800 ring-1 ring-orange-500/40'
                                : 'border-slate-200/70 dark:border-zinc-800 hover:border-slate-300'
                            }`}
                          >
                            <div
                              className="w-full aspect-[1200/500] rounded-lg relative overflow-hidden"
                              style={{ backgroundColor: tmpl.colorHex }}
                            >
                              {isSelected && (
                                <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
                                  <Check className="w-3.5 h-3.5 text-white stroke-[3]" />
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Publish Actions */}
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="lg:hidden px-4 py-2.5 rounded-full border border-slate-200 dark:border-zinc-800 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-semibold text-slate-700 dark:text-zinc-300 transition-colors cursor-pointer bg-transparent"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={(!title.trim() && !message.trim() && !imageUrl.trim()) || isCompressing}
                className="w-full lg:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 disabled:from-slate-300 disabled:to-slate-300 dark:disabled:from-zinc-800 dark:disabled:to-zinc-800 disabled:text-slate-500 text-white text-xs sm:text-sm font-bold shadow-sm active:scale-95 transition-all cursor-pointer border-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{postMode === 'broadcast_batch' ? 'Publish Batch' : postMode === 'banner' ? 'Publish Banner' : 'Send Notification'}</span>
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
