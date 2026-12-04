import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Sparkles,
  Send,
  RefreshCw,
  Database,
  Zap,
  ShieldCheck,
  FileSpreadsheet,
  Download,
  Pin,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Search,
  ArrowUpDown,
  BarChart3,
  Cpu,
  Flame,
  PanelRightClose,
  PanelRightOpen,
  Play,
  X,
  KeyRound,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import type { MathTest, TestAttempt } from '../../types';
import type { Batch, BatchEnrollment, BatchTestCard, Chapter, Lecture } from '../../lms/types';
import type { ElevateAiDigestResponse } from '../../lib/cloudflareApiClient';
import { secureStorage } from '../../lib/secureStorage';
import {
  askElevateAi,
  clearElevateAiSessionCache,
  loadElevateAiDigest,
  type ElevateAiChart,
  type ElevateAiProposedAction,
  type ElevateAiQuotaTelemetry,
  type ElevateAiTable,
} from '../../lib/elevateAiOrchestrator';

export interface ElevateAiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  tables?: ElevateAiTable[];
  charts?: ElevateAiChart[];
  proposedActions?: ElevateAiProposedAction[];
  telemetry?: ElevateAiQuotaTelemetry;
  error?: string;
}

export interface ElevateAiPageProps {
  workspaceId: string;
  workspaceName: string;
  batches: Batch[];
  batchTests: BatchTestCard[];
  tests: MathTest[];
  chapters: Chapter[];
  lectures: Lecture[];
  loadCurriculumForBatch?: (batchId: string) => Promise<void>;
  getEnrollmentsForBatch: (batchId: string) => BatchEnrollment[];
  cloudCohortAttemptsMap: Record<string, TestAttempt[]>;
  onMergeFetchedCohorts: (
    cohorts: Record<string, { testTitle: string; entries: Array<Record<string, unknown>> }>
  ) => void;
  pendingResetRequests: Array<{
    id?: string;
    uid?: string;
    userName?: string;
    userEmail?: string;
    reason?: string;
    status?: string;
  }>;
  dispatchLedgerCount: number;
  onPushTableToSheets: (table: ElevateAiTable) => Promise<{ ok: boolean; message: string }>;
  onExecuteProposedAction: (
    action: ElevateAiProposedAction
  ) => Promise<{ ok: boolean; message: string }>;
}

const CHART_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4'];

const DEFAULT_STARTER_PROMPTS = [
  {
    label: 'All Batches Overview (0 Cost)',
    prompt: 'Sabhi batches aur unke students count ki complete list dikhao',
    badge: 'Instant',
  },
  {
    label: 'Batch Videos & Hours Summary',
    prompt: 'Sabhi batches mein kitni videos, chapters aur kitne total hours hain?',
    badge: 'Content',
  },
  {
    label: 'Batch vs Batch Comparison',
    prompt: 'Sabhi batches ka test scores aur participation comparison table + chart banao',
    badge: 'Analytics',
  },
  {
    label: 'Weak & Unremediated Check',
    prompt: 'Remedial tests aur weak students (<40%) ki current status report do',
    badge: 'Remedial',
  },
];

function renderInlineSegments(text: string): React.ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((seg, j) => {
    if (seg.startsWith('**') && seg.endsWith('**')) {
      return (
        <strong key={j} className="font-semibold text-slate-900 dark:text-white">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`')) {
      return (
        <code
          key={j}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[12px] font-mono text-indigo-600 dark:text-indigo-300"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={j}>{seg}</React.Fragment>;
  });
}

function renderFormattedReply(text: string): React.ReactNode {
  const lines = String(text || '').split('\n');
  return lines.map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-2" />;
    if (trimmed.startsWith('### ')) {
      return (
        <h4 key={i} className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white pt-1.5">
          {renderInlineSegments(trimmed.slice(4))}
        </h4>
      );
    }
    if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
      return (
        <h3 key={i} className="text-sm sm:text-base font-bold text-slate-900 dark:text-white pt-1.5">
          {renderInlineSegments(trimmed.replace(/^#{1,2}\s+/, ''))}
        </h3>
      );
    }
    const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
    if (numMatch) {
      return (
        <div key={i} className="flex items-start gap-2 pl-1 text-[13.5px] leading-relaxed">
          <span className="font-bold text-indigo-600 dark:text-indigo-400 shrink-0 min-w-[18px]">
            {numMatch[1]}.
          </span>
          <div>{renderInlineSegments(numMatch[2])}</div>
        </div>
      );
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ') || trimmed.startsWith('* ')) {
      return (
        <div key={i} className="flex items-start gap-2 pl-1 text-[13.5px] leading-relaxed">
          <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
          <div>{renderInlineSegments(trimmed.slice(2))}</div>
        </div>
      );
    }
    return (
      <p key={i} className="text-[13.5px] leading-relaxed">
        {renderInlineSegments(line)}
      </p>
    );
  });
}

const InteractiveAiTable: React.FC<{
  table: ElevateAiTable;
  onPushToSheets: (table: ElevateAiTable) => Promise<{ ok: boolean; message: string }>;
}> = ({ table, onPushToSheets }) => {
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [pushState, setPushState] = useState<{ loading: boolean; msg?: string; ok?: boolean }>({
    loading: false,
  });

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rows = (table.rows || []).filter((r) =>
      !q ? true : r.some((cell) => String(cell ?? '').toLowerCase().includes(q))
    );
    if (sortCol !== null) {
      rows = [...rows].sort((a, b) => {
        const av = a[sortCol];
        const bv = b[sortCol];
        const an = Number(av);
        const bn = Number(bv);
        const cmp =
          Number.isFinite(an) && Number.isFinite(bn) && av !== '' && bv !== ''
            ? an - bn
            : String(av ?? '').localeCompare(String(bv ?? ''));
        return sortAsc ? cmp : -cmp;
      });
    }
    return rows;
  }, [table.rows, search, sortCol, sortAsc]);

  const handleCsvDownload = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [
      table.columns.map(esc).join(','),
      ...filteredRows.map((r) => r.map(esc).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(table.title || 'elevate_ai_report').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSheetsPush = async () => {
    if (pushState.loading) return;
    setPushState({ loading: true });
    try {
      const res = await onPushToSheets({ ...table, rows: filteredRows });
      setPushState({ loading: false, ok: res.ok, msg: res.message });
    } catch (err) {
      setPushState({
        loading: false,
        ok: false,
        msg: err instanceof Error ? err.message : 'Sheets push failed',
      });
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900/70 overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-900">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            {table.title || 'Generated Table'}
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
            {filteredRows.length} rows
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {(table.rows?.length || 0) > 6 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter rows..."
                className="pl-7 pr-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-800 dark:text-zinc-100 w-36 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          )}
          <button
            type="button"
            onClick={handleCsvDownload}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 transition"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={handleSheetsPush}
            disabled={pushState.loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white transition"
          >
            {pushState.loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5" />
            )}
            Send to Sheets
          </button>
        </div>
      </div>

      {pushState.msg && (
        <div
          className={`px-3.5 py-1.5 text-xs flex items-center gap-1.5 ${
            pushState.ok
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
              : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
          }`}
        >
          {pushState.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
          <span>{pushState.msg}</span>
        </div>
      )}

      <div className="overflow-x-auto max-h-80">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 bg-slate-50 dark:bg-zinc-800/95 border-b border-slate-200 dark:border-zinc-700">
            <tr>
              {table.columns.map((col, idx) => (
                <th
                  key={idx}
                  onClick={() => {
                    if (sortCol === idx) setSortAsc((p) => !p);
                    else {
                      setSortCol(idx);
                      setSortAsc(true);
                    }
                  }}
                  className="px-3 py-2 font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer select-none whitespace-nowrap hover:bg-slate-100 dark:hover:bg-zinc-700/60"
                >
                  <span className="inline-flex items-center gap-1">
                    {col}
                    <ArrowUpDown className="w-3 h-3 opacity-45" />
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, table.columns.length)}
                  className="px-3 py-4 text-center text-slate-400"
                >
                  No matching rows
                </td>
              </tr>
            ) : (
              filteredRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
                  {table.columns.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-1.5 text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                      {String(row[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const ElevateAiPage: React.FC<ElevateAiPageProps> = ({
  workspaceId,
  workspaceName,
  batches,
  batchTests,
  tests,
  chapters,
  lectures,
  loadCurriculumForBatch,
  getEnrollmentsForBatch,
  cloudCohortAttemptsMap,
  onMergeFetchedCohorts,
  pendingResetRequests,
  dispatchLedgerCount,
  onPushTableToSheets,
  onExecuteProposedAction,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [modelTier, setModelTier] = useState<'lite' | 'deep'>('lite');
  const [isLoading, setIsLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showInspector, setShowInspector] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [showKeyEditor, setShowKeyEditor] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [keyStatusMsg, setKeyStatusMsg] = useState('');
  const [hasCustomKeyOverride, setHasCustomKeyOverride] = useState<boolean>(() => {
    try {
      return Boolean((secureStorage.getItem('elevate_ai_override_gemini_key') || '').trim());
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  const [digestRes, setDigestRes] = useState<ElevateAiDigestResponse | null>(null);
  const [isRefreshingDigest, setIsRefreshingDigest] = useState(false);

  const [messages, setMessages] = useState<ElevateAiMessage[]>([]);
  const [actionStates, setActionStates] = useState<
    Record<string, { status: 'idle' | 'running' | 'done' | 'error' | 'dismissed'; message?: string }>
  >({});

  const pinnedStorageKey = `elevate_ai_pinned_prompts_v1_${workspaceId}`;
  const [pinnedPrompts, setPinnedPrompts] = useState<string[]>(() => {
    try {
      const raw = secureStorage.getItem(pinnedStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      const raw = secureStorage.getItem(pinnedStorageKey);
      setPinnedPrompts(raw ? JSON.parse(raw) : []);
    } catch {
      setPinnedPrompts([]);
    }
  }, [pinnedStorageKey]);

  const savePinned = (next: string[]) => {
    setPinnedPrompts(next);
    try {
      secureStorage.setItem(pinnedStorageKey, JSON.stringify(next));
    } catch {}
  };

  // Load lightweight cached KV digest once on entering Elevate AI tab (0 D1 reads when warm!)
  useEffect(() => {
    let active = true;
    loadElevateAiDigest(workspaceId, false)
      .then((res) => {
        if (active && res) setDigestRes(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [workspaceId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isLoading]);

  const sessionTotals = useMemo(() => {
    return messages.reduce(
      (acc, m) => {
        if (m.telemetry) {
          acc.d1 += m.telemetry.d1Reads;
          acc.kv += m.telemetry.kvReads;
          acc.do += m.telemetry.doCalls;
          acc.fs += m.telemetry.firestoreReads;
          acc.llm += m.telemetry.llmCalls;
          acc.tokens += m.telemetry.promptTokens + m.telemetry.outputTokens;
        }
        return acc;
      },
      {
        d1: digestRes?.telemetry?.d1Reads || 0,
        kv: digestRes?.telemetry?.kvReads || 0,
        do: digestRes?.telemetry?.doCalls || 0,
        fs: 0,
        llm: 0,
        tokens: 0,
      }
    );
  }, [messages, digestRes]);

  const handleRefreshDigest = async () => {
    if (isRefreshingDigest) return;
    setIsRefreshingDigest(true);
    clearElevateAiSessionCache();
    try {
      const fresh = await loadElevateAiDigest(workspaceId, true);
      setDigestRes(fresh);
    } finally {
      setIsRefreshingDigest(false);
    }
  };

  const handleSendPrompt = async (customPrompt?: string) => {
    const clean = String(customPrompt ?? promptInput).trim();
    if (!clean || isLoading) return;
    if (!customPrompt) setPromptInput('');

    const lastAssistantTable = [...messages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.tables && m.tables.length > 0)?.tables?.[0];

    const userMsg: ElevateAiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setIsLoading(true);

    try {
      const res = await askElevateAi({
        prompt: clean,
        localInput: {
          workspaceId,
          workspaceName,
          batches,
          batchTests,
          tests,
          chapters,
          lectures,
          loadCurriculumForBatch,
          getEnrollmentsForBatch,
          cloudCohortAttemptsMap,
          pendingResetRequests,
          dispatchLedgerCount,
        },
        history: messages.slice(-4).map((m) => ({ role: m.role, text: m.text })),
        lastTable: lastAssistantTable,
        cachedDigest: digestRes?.digest,
        hasWorkerGeminiKey: digestRes?.hasWorkerGeminiKey,
        modelTier,
      });

      if (res.digest) {
        setDigestRes((prev) => ({ ok: true, hasWorkerGeminiKey: prev?.hasWorkerGeminiKey, digest: res.digest }));
      }
      if (res.fetchedCohorts && Object.keys(res.fetchedCohorts).length > 0) {
        onMergeFetchedCohorts(res.fetchedCohorts);
      }

      const aiMsg: ElevateAiMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        text: res.reply,
        timestamp: new Date().toISOString(),
        tables: res.tables,
        charts: res.charts,
        proposedActions: res.proposedActions,
        telemetry: res.telemetry,
        error: res.ok ? undefined : res.error,
      };
      if (!res.ok && /API key|UNAUTHENTICATED|401/i.test(String(res.error || res.reply))) {
        setShowKeyEditor(true);
      }
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Failed to run Elevate AI query.',
          timestamp: new Date().toISOString(),
          error: 'Execution failed',
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRunAction = async (msgId: string, idx: number, action: ElevateAiProposedAction) => {
    const key = `${msgId}:${idx}`;
    setActionStates((prev) => ({ ...prev, [key]: { status: 'running' } }));
    try {
      const res = await onExecuteProposedAction(action);
      setActionStates((prev) => ({
        ...prev,
        [key]: { status: res.ok ? 'done' : 'error', message: res.message },
      }));
    } catch (err) {
      setActionStates((prev) => ({
        ...prev,
        [key]: {
          status: 'error',
          message: err instanceof Error ? err.message : 'Action execution failed',
        },
      }));
    }
  };

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 w-screen h-[100dvh] bg-slate-50 dark:bg-[#0b0c10] p-2 sm:p-4 flex flex-col gap-2.5 sm:gap-3'
          : 'flex flex-col w-full h-full min-h-0 gap-2 sm:gap-3'
      }
    >
      {/* Top Status & Zero-Waste Quota Control Bar */}
      <div className="rounded-none sm:rounded-2xl border-b sm:border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#16181f] px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0 shadow-xs">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-amber-500 text-white flex items-center justify-center shadow-sm shrink-0">
            <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">Elevate AI</h2>
              <span className="hidden md:inline-flex text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800/50">
                Master Console Only
              </span>
              <span className="text-[10px] sm:text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 truncate max-w-[140px] sm:max-w-none">
                {workspaceName}
              </span>
            </div>
            <p className="hidden sm:block text-xs text-slate-500 dark:text-zinc-400 truncate">
              4-Tier Zero-Waste Router: Local Memory → KV Digest → Indexed D1 / Targeted DO / Bounded Firestore
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {/* Model Mode Switcher */}
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-zinc-800/80 p-0.5 text-[11px] sm:text-xs">
            <button
              type="button"
              onClick={() => setModelTier('lite')}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg font-medium transition ${
                modelTier === 'lite'
                  ? 'bg-white dark:bg-zinc-700 text-indigo-600 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400'
              }`}
              title="Uses Tier-0 local shortcuts + Gemini Flash-Lite (lowest cost)"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Eco Lite</span>
            </button>
            <button
              type="button"
              onClick={() => setModelTier('deep')}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg font-medium transition ${
                modelTier === 'deep'
                  ? 'bg-white dark:bg-zinc-700 text-amber-600 dark:text-amber-300 shadow-sm'
                  : 'text-slate-600 dark:text-zinc-400'
              }`}
              title="Uses deeper reasoning model for complex multi-batch joins"
            >
              <Flame className="w-3.5 h-3.5" />
              <span>Deep</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleRefreshDigest}
            disabled={isRefreshingDigest}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 transition"
            title="Refresh cached server digest"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingDigest ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh Digest</span>
          </button>

          <button
            type="button"
            onClick={() => setShowKeyEditor((k) => !k)}
            className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-medium border transition ${
              showKeyEditor || hasCustomKeyOverride
                ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200'
            }`}
            title="Change or override Gemini API key live in browser"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{hasCustomKeyOverride ? 'Custom Key' : 'API Key'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300"
            title={isFullscreen ? 'Exit Full View (Esc)' : 'Expand Full View'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setShowInspector((s) => !s)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-300"
            title="Toggle Quota Guard & Pinned Reports"
          >
            {showInspector ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Inline Gemini API Key Override Bar */}
      {showKeyEditor && (
        <div className="mx-2 sm:mx-0 rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/30 px-3 sm:px-4 py-2.5 flex flex-wrap items-center gap-2 shrink-0">
          <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
            {hasCustomKeyOverride ? 'UI Key Override Active' : digestRes?.hasWorkerGeminiKey ? 'Using Cloudflare Server Key' : 'Gemini API Key:'}
          </span>
          <input
            type="password"
            value={apiKeyDraft}
            onChange={(e) => setApiKeyDraft(e.target.value)}
            placeholder="Paste Gemini API key (AIza... or AQ....) — takes effect immediately"
            className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          <button
            type="button"
            onClick={() => {
              const cleaned = apiKeyDraft.trim();
              if (cleaned.length < 15) {
                setKeyStatusMsg('Key too short — paste a valid Gemini API key.');
                return;
              }
              try {
                secureStorage.setItem('elevate_ai_override_gemini_key', cleaned);
                setHasCustomKeyOverride(true);
                setApiKeyDraft('');
                setKeyStatusMsg('Saved! Queries will use your pasted key immediately.');
              } catch {
                setKeyStatusMsg('Failed to save key in browser Vault.');
              }
            }}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white"
          >
            Save & Use Key
          </button>
          {hasCustomKeyOverride && digestRes?.hasWorkerGeminiKey && (
            <button
              type="button"
              onClick={() => {
                try {
                  secureStorage.removeItem('elevate_ai_override_gemini_key');
                } catch {}
                setHasCustomKeyOverride(false);
                setKeyStatusMsg('Reverted to Cloudflare Server Key.');
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-amber-400/70 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40"
            >
              Use Server Key
            </button>
          )}
          {keyStatusMsg && (
            <span className="text-xs font-medium text-amber-800 dark:text-amber-200">{keyStatusMsg}</span>
          )}
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="flex-1 min-h-0 flex gap-3">
        {/* Conversation & Dynamic Canvas */}
        <div className="flex-1 min-w-0 flex flex-col rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#16181f] overflow-hidden shadow-sm">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 ? (
              <div className="max-w-3xl mx-auto py-8 space-y-6">
                <div className="text-center space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Cpu className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    Ask Anything About Your App, Batches & Students
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 max-w-xl mx-auto">
                    Hinglish ya English mein kuch bhi puchhein — Elevate AI pehle local cache & KV digest check karta hai taaki aapka Cloudflare aur Firebase quota minimal rahe.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {DEFAULT_STARTER_PROMPTS.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSendPrompt(item.prompt)}
                      className="text-left p-3.5 rounded-xl border border-slate-200 dark:border-zinc-800 hover:border-indigo-400 dark:hover:border-indigo-500/60 bg-slate-50/60 dark:bg-zinc-900/50 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition group"
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-300">
                          {item.label}
                        </span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-100/80 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                          {item.badge}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-zinc-400 line-clamp-2">{item.prompt}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-2xl rounded-2xl rounded-tr-sm px-4 py-2.5 bg-indigo-600 text-white text-sm shadow-sm flex items-start gap-2">
                      <span>{msg.text}</span>
                      {!pinnedPrompts.includes(msg.text) && (
                        <button
                          type="button"
                          onClick={() => savePinned([msg.text, ...pinnedPrompts].slice(0, 12))}
                          className="opacity-75 hover:opacity-100 mt-0.5 shrink-0"
                          title="Pin this prompt"
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="w-full max-w-4xl rounded-2xl rounded-tl-sm border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/50 p-4 space-y-3">
                      {msg.error && (
                        <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>{msg.error}</span>
                        </div>
                      )}

                      <div className="text-slate-700 dark:text-zinc-200 space-y-1">
                        {renderFormattedReply(msg.text)}
                      </div>

                      {/* Auto Charts */}
                      {msg.charts &&
                        msg.charts.map((chart, cIdx) => (
                          <div
                            key={cIdx}
                            className="mt-3 p-3.5 rounded-xl border border-slate-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900/70"
                          >
                            <div className="flex items-center gap-2 mb-2">
                              <BarChart3 className="w-4 h-4 text-indigo-500" />
                              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100">
                                {chart.title}
                              </span>
                            </div>
                            <div className="h-56 w-full">
                              <ResponsiveContainer width="100%" height="100%">
                                {chart.type === 'line' ? (
                                  <LineChart data={chart.data}>
                                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                                    <XAxis dataKey={chart.xKey} tick={{ fontSize: 11 }} />
                                    <YAxis tick={{ fontSize: 11 }} />
                                    <Tooltip />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    {chart.seriesKeys.map((sk, sIdx) => (
                                      <Line
                                        key={sk}
                                        type="monotone"
                                        dataKey={sk}
                                        stroke={CHART_COLORS[sIdx % CHART_COLORS.length]}
                                        strokeWidth={2}
                                      />
                                    ))}
                                  </LineChart>
                                ) : (
                                  <BarChart data={chart.data}>
                                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                                    <XAxis dataKey={chart.xKey} tick={{ fontSize: 11 }} />
                                    <YAxis tick={{ fontSize: 11 }} />
                                    <Tooltip />
                                    <Legend wrapperStyle={{ fontSize: 11 }} />
                                    {chart.seriesKeys.map((sk, sIdx) => (
                                      <Bar
                                        key={sk}
                                        dataKey={sk}
                                        fill={CHART_COLORS[sIdx % CHART_COLORS.length]}
                                        radius={[4, 4, 0, 0]}
                                      />
                                    ))}
                                  </BarChart>
                                )}
                              </ResponsiveContainer>
                            </div>
                          </div>
                        ))}

                      {/* Interactive Tables with CSV + 1-Click Send to Google Sheets */}
                      {msg.tables &&
                        msg.tables.map((t, tIdx) => (
                          <InteractiveAiTable
                            key={tIdx}
                            table={t}
                            onPushToSheets={onPushTableToSheets}
                          />
                        ))}

                      {/* Confirmation-Gated App Control Action Cards */}
                      {msg.proposedActions &&
                        msg.proposedActions.map((act, aIdx) => {
                          const key = `${msg.id}:${aIdx}`;
                          const st = actionStates[key] || { status: 'idle' };
                          if (st.status === 'dismissed') return null;
                          return (
                            <div
                              key={aIdx}
                              className="mt-2 p-3.5 rounded-xl border border-amber-300/70 dark:border-amber-700/50 bg-amber-50/70 dark:bg-amber-950/20 space-y-2"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                                    <ShieldCheck className="w-4 h-4" />
                                    <span>Action Confirmation: {act.title}</span>
                                  </div>
                                  <p className="text-xs text-slate-600 dark:text-zinc-300 mt-0.5">
                                    {act.description}
                                  </p>
                                </div>
                                {st.status === 'idle' && (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleRunAction(msg.id, aIdx, act)}
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white"
                                    >
                                      <Play className="w-3 h-3" />
                                      Confirm & Run
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActionStates((prev) => ({
                                          ...prev,
                                          [key]: { status: 'dismissed' },
                                        }))
                                      }
                                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
                                      title="Dismiss action"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                              {st.status === 'running' && (
                                <div className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Executing action safely...
                                </div>
                              )}
                              {(st.status === 'done' || st.status === 'error') && st.message && (
                                <div
                                  className={`text-xs flex items-center gap-1.5 font-medium ${
                                    st.status === 'done'
                                      ? 'text-emerald-700 dark:text-emerald-300'
                                      : 'text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  {st.status === 'done' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  ) : (
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                  )}
                                  <span>{st.message}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}

                      {/* Transparent Telemetry Pill */}
                      {msg.telemetry && (
                        <div className="pt-2 border-t border-slate-200/70 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-medium">
                            {msg.telemetry.tierUsed === 'tier0_local'
                              ? 'Tier-0 Instant Cache'
                              : msg.telemetry.digestCacheHit
                                ? 'KV Digest Warm'
                                : 'Worker AI Tools'}
                          </span>
                          <span>D1 reads: {msg.telemetry.d1Reads}</span>
                          <span>• DO calls: {msg.telemetry.doCalls}</span>
                          <span>• Firebase: {msg.telemetry.firestoreReads}</span>
                          <span>
                            • Tokens: {msg.telemetry.promptTokens + msg.telemetry.outputTokens}
                          </span>
                          <span>• {msg.telemetry.latencyMs}ms</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
            {isLoading && (
              <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 pl-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                <span>Checking local cache & minimal server sources...</span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Prompt Bar */}
          <div className="p-2.5 sm:p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/70 shrink-0">
            <div className="flex items-end gap-2">
              <textarea
                rows={1}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendPrompt();
                  }
                }}
                placeholder="Ask Elevate AI anything... (e.g., 'Batch A vs B comparison table + Google Sheet bhejo')"
                className="flex-1 min-h-[44px] max-h-32 resize-y rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 sm:px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={() => handleSendPrompt()}
                disabled={isLoading || !promptInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold shadow-sm transition shrink-0"
              >
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Ask</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Context, Quota & Pinned Reports Rail (Desktop side rail + Mobile/Tablet slide-over drawer) */}
        {showInspector && (
          <div className="fixed inset-0 z-50 lg:static lg:inset-auto lg:z-auto flex justify-end lg:block">
            <div
              className="fixed inset-0 bg-black/40 backdrop-blur-[1px] lg:hidden"
              onClick={() => setShowInspector(false)}
            />
            <aside className="relative z-10 w-80 max-w-[88vw] lg:w-72 xl:w-80 h-full shrink-0 flex flex-col gap-3 overflow-y-auto bg-slate-50 dark:bg-[#0b0c10] lg:bg-transparent lg:dark:bg-transparent p-3 lg:p-0 shadow-2xl lg:shadow-none">
              <div className="flex items-center justify-between lg:hidden pb-1">
                <span className="text-xs font-bold text-slate-700 dark:text-zinc-200">Quota & Context</span>
                <button
                  type="button"
                  onClick={() => setShowInspector(false)}
                  className="p-1.5 rounded-lg bg-white dark:bg-zinc-800 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            {/* Session Quota Guard */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#16181f] p-3.5 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-zinc-100">
                  <Database className="w-4 h-4 text-emerald-500" />
                  <span>Session Quota Guard</span>
                </div>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                  Optimized
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-zinc-900">
                  <div className="text-[10px] text-slate-400">D1 Reads</div>
                  <div className="font-bold text-slate-800 dark:text-white">{sessionTotals.d1}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-zinc-900">
                  <div className="text-[10px] text-slate-400">DO Calls</div>
                  <div className="font-bold text-slate-800 dark:text-white">{sessionTotals.do}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-zinc-900">
                  <div className="text-[10px] text-slate-400">Firebase Reads</div>
                  <div className="font-bold text-slate-800 dark:text-white">{sessionTotals.fs}</div>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-zinc-900">
                  <div className="text-[10px] text-slate-400">AI Tokens</div>
                  <div className="font-bold text-slate-800 dark:text-white">
                    {sessionTotals.tokens.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* Warm Knowledge Inventory */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#16181f] p-3.5 space-y-2 shadow-sm text-xs">
              <div className="font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-indigo-500" />
                <span>Warm Knowledge Index</span>
              </div>
              <div className="space-y-1.5 text-slate-600 dark:text-zinc-300">
                <div className="flex justify-between">
                  <span>Batches Loaded</span>
                  <span className="font-semibold">
                    {Math.max(batches.length, digestRes?.digest?.batches.length || 0)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Videos Indexed (Safe)</span>
                  <span className="font-semibold">
                    {Math.max(
                      lectures.length,
                      (digestRes?.digest?.batches || []).reduce((s, b) => s + (b.videosCount || 0), 0)
                    )}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Cached Cohorts (DO)</span>
                  <span className="font-semibold">
                    {Object.keys(cloudCohortAttemptsMap).filter((k) => !k.endsWith('__guests')).length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Pending Resets</span>
                  <span className="font-semibold">{pendingResetRequests.length}</span>
                </div>
                <div className="flex justify-between">
                  <span>Live Classes</span>
                  <span className="font-semibold">{digestRes?.digest?.liveSessionsActive ?? 0}</span>
                </div>
                <div className="flex justify-between">
                  <span>Google Sheets Bridge</span>
                  <span
                    className={`font-semibold ${
                      digestRes?.digest?.appsScriptConfigured ? 'text-emerald-600' : 'text-amber-500'
                    }`}
                  >
                    {digestRes?.digest?.appsScriptConfigured ? 'Connected' : 'Check Config'}
                  </span>
                </div>
              </div>
            </div>

            {/* Pinned Prompts */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#16181f] p-3.5 space-y-2 shadow-sm flex-1 min-h-0 flex flex-col">
              <div className="font-bold text-xs text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                <Pin className="w-3.5 h-3.5 text-amber-500" />
                <span>Pinned Queries</span>
              </div>
              {pinnedPrompts.length === 0 ? (
                <p className="text-[11px] text-slate-400">
                  Click the pin icon on any sent prompt to save quick 1-click reports here.
                </p>
              ) : (
                <div className="space-y-1.5 overflow-y-auto">
                  {pinnedPrompts.map((p, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-1.5 p-2 rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-100 dark:border-zinc-800"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                            setShowInspector(false);
                          }
                          handleSendPrompt(p);
                        }}
                        className="text-left text-xs text-slate-700 dark:text-zinc-200 hover:text-indigo-600 dark:hover:text-indigo-300 line-clamp-2 flex-1"
                      >
                        {p}
                      </button>
                      <button
                        type="button"
                        onClick={() => savePinned(pinnedPrompts.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-rose-500 p-1 shrink-0"
                        title="Remove pin"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
          </div>
        )}
      </div>
    </div>
  );
};
