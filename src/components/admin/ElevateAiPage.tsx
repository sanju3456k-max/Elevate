import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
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
  SquarePen,
  ChevronDown,
  ChevronUp,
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

type ActionStatusEntry = {
  status: 'idle' | 'running' | 'done' | 'error' | 'dismissed';
  message?: string;
};

const CHART_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4'];

const DEFAULT_STARTER_PROMPTS = [
  {
    label: 'All Batches Overview',
    prompt: 'Sabhi batches aur unke students count ki complete list dikhao',
    badge: 'Instant',
  },
  {
    label: 'Videos & Hours Summary',
    prompt: 'Sabhi batches mein kitni videos, chapters aur kitne total hours hain?',
    badge: 'Content',
  },
  {
    label: 'Batch vs Batch Comparison',
    prompt: 'Sabhi batches ka test scores aur participation comparison table + chart banao',
    badge: 'Analytics',
  },
  {
    label: 'Weak & Remedial Check',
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
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-[12px] font-mono text-indigo-600 dark:text-indigo-300 [overflow-wrap:anywhere]"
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
          <span className="font-bold text-indigo-600 dark:text-indigo-400 shrink-0 min-w-[18px] tabular-nums">
            {numMatch[1]}.
          </span>
          <div className="min-w-0 [overflow-wrap:anywhere]">{renderInlineSegments(numMatch[2])}</div>
        </div>
      );
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ') || trimmed.startsWith('* ')) {
      return (
        <div key={i} className="flex items-start gap-2 pl-1 text-[13.5px] leading-relaxed">
          <span className="mt-2 w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />
          <div className="min-w-0 [overflow-wrap:anywhere]">{renderInlineSegments(trimmed.slice(2))}</div>
        </div>
      );
    }
    return (
      <p key={i} className="text-[13.5px] leading-relaxed [overflow-wrap:anywhere]">
        {renderInlineSegments(line)}
      </p>
    );
  });
}

const AiChartCard = React.memo<{ chart: ElevateAiChart }>(({ chart }) => (
  <div className="mt-3 p-3 sm:p-3.5 rounded-xl border border-slate-200 dark:border-zinc-700/80 bg-white dark:bg-zinc-900/70">
    <div className="flex items-center gap-2 mb-2.5">
      <BarChart3 className="w-4 h-4 text-indigo-500 shrink-0" />
      <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 truncate">
        {chart.title}
      </span>
    </div>
    <div className="h-48 sm:h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        {chart.type === 'line' ? (
          <LineChart data={chart.data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey={chart.xKey} tick={{ fontSize: 10 }} />
            <YAxis width={34} tick={{ fontSize: 10 }} />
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
          <BarChart data={chart.data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
            <XAxis dataKey={chart.xKey} tick={{ fontSize: 10 }} />
            <YAxis width={34} tick={{ fontSize: 10 }} />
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
));
AiChartCard.displayName = 'AiChartCard';

const InteractiveAiTable = React.memo<{
  table: ElevateAiTable;
  onPushToSheets: (table: ElevateAiTable) => Promise<{ ok: boolean; message: string }>;
}>(({ table, onPushToSheets }) => {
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
      <div className="px-3 sm:px-3.5 py-2.5 border-b border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-900">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
            {table.title || 'Generated Table'}
          </span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 tabular-nums shrink-0">
            {filteredRows.length} rows
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {(table.rows?.length || 0) > 6 && (
            <div className="relative flex-1 sm:flex-initial min-w-[120px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter rows..."
                aria-label="Filter table rows"
                className="w-full sm:w-36 pl-7 pr-2 py-1.5 sm:py-1 text-xs rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-800 dark:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          )}
          <button
            type="button"
            onClick={handleCsvDownload}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 transition shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleSheetsPush}
            disabled={pushState.loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white transition shrink-0"
          >
            {pushState.loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5" />
            )}
            <span>Sheets</span>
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
          {pushState.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{pushState.msg}</span>
        </div>
      )}

      <div
        role="region"
        aria-label={table.title || 'Data table'}
        tabIndex={0}
        className="overflow-x-auto max-h-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
      >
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
                    <td key={cIdx} className="px-3 py-1.5 text-slate-700 dark:text-zinc-300 whitespace-nowrap tabular-nums">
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
});
InteractiveAiTable.displayName = 'InteractiveAiTable';

const TelemetryPill = React.memo<{ telemetry: ElevateAiQuotaTelemetry }>(({ telemetry }) => {
  const [expanded, setExpanded] = useState(false);

  const tierLabel =
    telemetry.tierUsed === 'tier0_local'
      ? '⚡ Tier-0'
      : telemetry.digestCacheHit
        ? 'KV Digest'
        : 'Worker AI';

  const totalTokens = telemetry.promptTokens + telemetry.outputTokens;
  const dbCount = telemetry.d1Reads + telemetry.doCalls + telemetry.firestoreReads;

  const summary =
    telemetry.tierUsed === 'tier0_local'
      ? `${tierLabel} · ${dbCount} DB · ${telemetry.latencyMs}ms`
      : `${tierLabel} · ${totalTokens} tok · ${telemetry.latencyMs}ms`;

  return (
    <div className="pt-1.5">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100/90 hover:bg-slate-200/80 dark:bg-zinc-800/80 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 transition tabular-nums"
      >
        <span>{summary}</span>
        {expanded ? <ChevronUp className="w-3 h-3 opacity-60" /> : <ChevronDown className="w-3 h-3 opacity-60" />}
      </button>

      {expanded && (
        <div className="mt-2 px-3 py-2 rounded-xl bg-slate-100/70 dark:bg-zinc-800/50 border border-slate-200/70 dark:border-zinc-700/60 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-zinc-300 tabular-nums">
          <span>
            <strong className="font-semibold">D1:</strong> {telemetry.d1Reads}
          </span>
          <span>
            <strong className="font-semibold">DO:</strong> {telemetry.doCalls}
          </span>
          <span>
            <strong className="font-semibold">Firebase:</strong> {telemetry.firestoreReads}
          </span>
          <span>
            <strong className="font-semibold">Tokens:</strong> {totalTokens}
          </span>
          {telemetry.modelUsed && (
            <span>
              <strong className="font-semibold">Model:</strong> {telemetry.modelUsed}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
TelemetryPill.displayName = 'TelemetryPill';

const MessageItem = React.memo<{
  msg: ElevateAiMessage;
  isPinned: boolean;
  onPinPrompt: (text: string) => void;
  actionStates: Record<string, ActionStatusEntry>;
  onRunAction: (msgId: string, idx: number, action: ElevateAiProposedAction) => void;
  onDismissAction: (key: string) => void;
  onPushTableToSheets: (table: ElevateAiTable) => Promise<{ ok: boolean; message: string }>;
}>(({
  msg,
  isPinned,
  onPinPrompt,
  actionStates,
  onRunAction,
  onDismissAction,
  onPushTableToSheets,
}) => {
  return (
    <div
      className={`flex flex-col [content-visibility:auto] [contain-intrinsic-size:auto_180px] ${
        msg.role === 'user' ? 'items-end' : 'items-start'
      }`}
    >
      {msg.role === 'user' ? (
        <div className="max-w-[88%] sm:max-w-xl rounded-2xl rounded-tr-sm px-3.5 sm:px-4 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 text-sm flex items-start gap-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{msg.text}</span>
          {!isPinned && (
            <button
              type="button"
              onClick={() => onPinPrompt(msg.text)}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 mt-0.5 shrink-0 p-0.5 transition"
              title="Pin this prompt"
              aria-label="Pin this prompt"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ) : (
        <div className="w-full py-1 space-y-3">
          {msg.error && (
            <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{msg.error}</span>
            </div>
          )}

          <div className="text-slate-700 dark:text-zinc-200 space-y-1">
            {renderFormattedReply(msg.text)}
          </div>

          {/* Auto Charts */}
          {msg.charts && msg.charts.map((chart, cIdx) => <AiChartCard key={cIdx} chart={chart} />)}

          {/* Interactive Tables with CSV + 1-Click Send to Google Sheets */}
          {msg.tables &&
            msg.tables.map((t, tIdx) => (
              <InteractiveAiTable key={tIdx} table={t} onPushToSheets={onPushTableToSheets} />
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
                  className="mt-2 p-3 sm:p-3.5 rounded-xl border border-amber-300/70 dark:border-amber-700/50 bg-amber-50/70 dark:bg-amber-950/20 space-y-2"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span className="[overflow-wrap:anywhere]">Action Confirmation: {act.title}</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-zinc-300 mt-0.5 [overflow-wrap:anywhere]">
                        {act.description}
                      </p>
                    </div>
                    {st.status === 'idle' && (
                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
                        <button
                          type="button"
                          onClick={() => onRunAction(msg.id, aIdx, act)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white min-h-[36px] sm:min-h-0"
                        >
                          <Play className="w-3 h-3" />
                          <span>Confirm & Run</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDismissAction(key)}
                          className="p-2 sm:p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
                          title="Dismiss action"
                          aria-label="Dismiss action"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  {st.status === 'running' && (
                    <div className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>Executing action safely...</span>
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
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="min-w-0 [overflow-wrap:anywhere]">{st.message}</span>
                    </div>
                  )}
                </div>
              );
            })}

          {/* Minimal Expandable Telemetry Pill */}
          {msg.telemetry && <TelemetryPill telemetry={msg.telemetry} />}
        </div>
      )}
    </div>
  );
});
MessageItem.displayName = 'MessageItem';

const PromptComposer = React.memo<{
  isLoading: boolean;
  onSend: (prompt: string) => void;
  pinnedPrompts: string[];
  showPinnedStrip: boolean;
}>(({ isLoading, onSend, pinnedPrompts, showPinnedStrip }) => {
  const [promptInput, setPromptInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, []);

  useEffect(() => {
    syncTextareaHeight();
  }, [promptInput, syncTextareaHeight]);

  const submit = () => {
    const clean = promptInput.trim();
    if (!clean || isLoading) return;
    setPromptInput('');
    onSend(clean);
  };

  return (
    <div className="bg-white dark:bg-[#0b0c10] px-3 sm:px-6 pt-2 pb-[max(0.85rem,env(safe-area-inset-bottom))] shrink-0">
      <div className="max-w-3xl mx-auto w-full space-y-2">
        {showPinnedStrip && pinnedPrompts.length > 0 && (
          <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
            <Pin className="w-3 h-3 text-slate-400 shrink-0" />
            {pinnedPrompts.map((p, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSend(p)}
                disabled={isLoading}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-300 hover:border-slate-300 whitespace-nowrap max-w-[200px] truncate shrink-0 transition"
              >
                {p}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-1.5 pl-3.5 shadow-[0_1px_4px_rgba(0,0,0,0.03)] focus-within:border-slate-400 dark:focus-within:border-zinc-600 transition-colors">
          <textarea
            ref={textareaRef}
            rows={1}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Message ElevateAi..."
            aria-label="Message ElevateAi"
            className="flex-1 min-h-[36px] max-h-32 resize-none [field-sizing:content] bg-transparent py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none leading-snug"
          />
          <button
            type="button"
            onClick={submit}
            disabled={isLoading || !promptInput.trim()}
            aria-label="Send prompt"
            className="inline-flex items-center justify-center gap-1.5 h-10 w-10 sm:w-auto sm:h-9 sm:px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-zinc-200 disabled:opacity-30 text-white dark:text-slate-900 text-xs font-semibold transition shrink-0"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">Ask</span>
          </button>
        </div>
      </div>
    </div>
  );
});
PromptComposer.displayName = 'PromptComposer';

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
    if (!isFullscreen && !showInspector) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showInspector && typeof window !== 'undefined' && window.innerWidth < 1024) {
        setShowInspector(false);
        return;
      }
      if (isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen, showInspector]);

  const [digestRes, setDigestRes] = useState<ElevateAiDigestResponse | null>(null);
  const [isRefreshingDigest, setIsRefreshingDigest] = useState(false);

  const [messages, setMessages] = useState<ElevateAiMessage[]>([]);
  const [actionStates, setActionStates] = useState<Record<string, ActionStatusEntry>>({});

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

  const savePinned = useCallback(
    (next: string[]) => {
      setPinnedPrompts(next);
      try {
        secureStorage.setItem(pinnedStorageKey, JSON.stringify(next));
      } catch {}
    },
    [pinnedStorageKey]
  );

  const handlePinPrompt = useCallback(
    (text: string) => {
      setPinnedPrompts((prev) => {
        if (prev.includes(text)) return prev;
        const next = [text, ...prev].slice(0, 12);
        try {
          secureStorage.setItem(pinnedStorageKey, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [pinnedStorageKey]
  );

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

  const handleNewChat = () => {
    if (isLoading) return;
    setMessages([]);
    setActionStates({});
  };

  const latestContextRef = useRef({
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
    digestRes,
    modelTier,
    messages,
    isLoading,
  });
  latestContextRef.current = {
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
    digestRes,
    modelTier,
    messages,
    isLoading,
  };

  const handleSendPrompt = useCallback(async (promptText: string) => {
    const clean = String(promptText ?? '').trim();
    const ctx = latestContextRef.current;
    if (!clean || ctx.isLoading) return;

    const lastAssistantTable = [...ctx.messages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.tables && m.tables.length > 0)?.tables?.[0];

    const userMsg: ElevateAiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const res = await askElevateAi({
        prompt: clean,
        localInput: {
          workspaceId: ctx.workspaceId,
          workspaceName: ctx.workspaceName,
          batches: ctx.batches,
          batchTests: ctx.batchTests,
          tests: ctx.tests,
          chapters: ctx.chapters,
          lectures: ctx.lectures,
          loadCurriculumForBatch: ctx.loadCurriculumForBatch,
          getEnrollmentsForBatch: ctx.getEnrollmentsForBatch,
          cloudCohortAttemptsMap: ctx.cloudCohortAttemptsMap,
          pendingResetRequests: ctx.pendingResetRequests,
          dispatchLedgerCount: ctx.dispatchLedgerCount,
        },
        history: ctx.messages.slice(-4).map((m) => ({ role: m.role, text: m.text })),
        lastTable: lastAssistantTable,
        cachedDigest: ctx.digestRes?.digest,
        hasWorkerGeminiKey: ctx.digestRes?.hasWorkerGeminiKey,
        modelTier: ctx.modelTier,
      });

      if (res.digest) {
        setDigestRes((prev) => ({ ok: true, hasWorkerGeminiKey: prev?.hasWorkerGeminiKey, digest: res.digest }));
      }
      if (res.fetchedCohorts && Object.keys(res.fetchedCohorts).length > 0) {
        ctx.onMergeFetchedCohorts(res.fetchedCohorts);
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
  }, []);

  const handleRunAction = useCallback(
    async (msgId: string, idx: number, action: ElevateAiProposedAction) => {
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
    },
    [onExecuteProposedAction]
  );

  const handleDismissAction = useCallback((key: string) => {
    setActionStates((prev) => ({
      ...prev,
      [key]: { status: 'dismissed' },
    }));
  }, []);

  const isDigestWarm = Boolean(digestRes?.digest);

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 w-screen h-[100dvh] bg-white dark:bg-[#0b0c10] flex flex-col'
          : 'flex flex-col w-full h-full min-h-0 bg-white dark:bg-[#0b0c10]'
      }
    >
      {/* Top Bar */}
      <div className="min-h-[50px] border-b border-slate-100 dark:border-zinc-800/80 bg-white dark:bg-[#0b0c10] px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="font-heading text-[15px] sm:text-base font-medium tracking-[0.02em] text-slate-900 dark:text-white select-none"
            title={`${workspaceName} · ${isDigestWarm ? 'Digest Warm' : 'Idle'}`}
          >
            ElevateAi
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* Eco / Deep Segmented Pill */}
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-zinc-900 p-0.5 text-[11px] sm:text-xs">
            <button
              type="button"
              onClick={() => setModelTier('lite')}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 min-h-[34px] sm:min-h-[28px] [@media(pointer:coarse)]:min-h-[40px] rounded-md font-medium transition ${
                modelTier === 'lite'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
              title="Eco mode: Tier-0 local shortcuts + Gemini Flash-Lite"
            >
              <Zap className="w-3 h-3" />
              <span>Eco</span>
            </button>
            <button
              type="button"
              onClick={() => setModelTier('deep')}
              className={`inline-flex items-center gap-1 px-2 sm:px-2.5 min-h-[34px] sm:min-h-[28px] [@media(pointer:coarse)]:min-h-[40px] rounded-md font-medium transition ${
                modelTier === 'deep'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
              title="Deep mode: Deeper reasoning for complex multi-batch joins"
            >
              <Flame className="w-3 h-3" />
              <span>Deep</span>
            </button>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleNewChat}
              disabled={isLoading}
              className="inline-flex items-center justify-center gap-1 px-2.5 min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] rounded-lg text-xs font-medium text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition"
              title="Start a new chat"
              aria-label="New chat"
            >
              <SquarePen className="w-3.5 h-3.5" />
              <span className="hidden md:inline">New</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleRefreshDigest}
            disabled={isRefreshingDigest}
            className="inline-flex items-center justify-center gap-1.5 min-w-[38px] sm:min-w-[32px] px-2 min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] rounded-lg text-xs font-medium text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition"
            title="Refresh cached server digest"
            aria-label="Refresh Digest"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingDigest ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setShowKeyEditor((k) => !k)}
            className={`inline-flex items-center justify-center gap-1.5 min-w-[38px] sm:min-w-[32px] px-2 min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] rounded-lg text-xs font-medium transition ${
              showKeyEditor || hasCustomKeyOverride
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
            title="Change or override Gemini API key live in browser"
            aria-label="API Key"
          >
            <KeyRound className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setIsFullscreen((f) => !f)}
            className="hidden sm:inline-flex items-center justify-center min-w-[32px] px-2 min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] rounded-lg text-xs font-medium text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800 transition"
            title={isFullscreen ? 'Exit Full View (Esc)' : 'Expand Full View'}
            aria-label={isFullscreen ? 'Exit Full View' : 'Expand Full View'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setShowInspector((s) => !s)}
            className={`inline-flex items-center justify-center min-w-[38px] sm:min-w-[32px] px-2 min-h-[38px] sm:min-h-[32px] [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] rounded-lg text-xs font-medium transition ${
              showInspector
                ? 'bg-slate-100 dark:bg-zinc-800 text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-800'
            }`}
            title="Toggle Quota Guard & Pinned Queries"
            aria-label="Toggle Inspector"
          >
            {showInspector ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Inline Gemini API Key Override Bar */}
      {showKeyEditor && (
        <div className="mx-2 sm:mx-0 rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/90 dark:bg-amber-950/30 px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <KeyRound className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              {hasCustomKeyOverride
                ? 'UI Key Override Active'
                : digestRes?.hasWorkerGeminiKey
                  ? 'Using Cloudflare Server Key'
                  : 'Gemini API Key:'}
            </span>
          </div>
          <input
            type="password"
            value={apiKeyDraft}
            onChange={(e) => setApiKeyDraft(e.target.value)}
            placeholder="Paste Gemini API key (AIza... or AQ....)"
            className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[200px] px-3 py-2 sm:py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          <div className="flex items-center gap-2 flex-wrap">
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
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="flex-1 min-h-0 flex">
        {/* Conversation & Dynamic Canvas */}
        <div className="flex-1 min-w-0 flex flex-col bg-white dark:bg-[#0b0c10] overflow-hidden">
          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6">
            <div className="max-w-3xl mx-auto w-full space-y-5">
              {messages.length === 0 ? (
                <div className="py-8 sm:py-16 space-y-7">
                  <div className="text-center space-y-2">
                    <h3 className="font-heading text-xl sm:text-2xl font-light tracking-[0.025em] text-slate-900 dark:text-white">
                      ElevateAi
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
                      Ask anything about your batches, tests, or students.
                    </p>
                  </div>

                  {pinnedPrompts.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 px-0.5">
                        <Pin className="w-3 h-3" />
                        <span>Pinned</span>
                      </div>
                      <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-1">
                        {pinnedPrompts.map((p, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleSendPrompt(p)}
                            className="px-3 py-1.5 rounded-full text-xs font-medium bg-white hover:bg-slate-50 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-200 border border-slate-200 dark:border-zinc-800 whitespace-nowrap max-w-[240px] truncate shrink-0 transition"
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {DEFAULT_STARTER_PROMPTS.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSendPrompt(item.prompt)}
                        className="text-left p-3.5 rounded-xl border border-slate-200/80 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 bg-white dark:bg-zinc-900/40 hover:bg-slate-50/70 dark:hover:bg-zinc-900 transition group"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-medium text-slate-900 dark:text-zinc-100 truncate">
                            {item.label}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 shrink-0">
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
                  <MessageItem
                    key={msg.id}
                    msg={msg}
                    isPinned={pinnedPrompts.includes(msg.text)}
                    onPinPrompt={handlePinPrompt}
                    actionStates={actionStates}
                    onRunAction={handleRunAction}
                    onDismissAction={handleDismissAction}
                    onPushTableToSheets={onPushTableToSheets}
                  />
                ))
              )}

              {isLoading && (
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400 pl-1">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-500 shrink-0" />
                  <span>Checking local cache & minimal server sources...</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
          </div>

          <PromptComposer
            isLoading={isLoading}
            onSend={handleSendPrompt}
            pinnedPrompts={pinnedPrompts}
            showPinnedStrip={messages.length > 0}
          />
        </div>

        {/* Minimal Inspector Rail (Desktop side rail + Mobile/Tablet slide-over drawer) */}
        {showInspector && (
          <div className="fixed inset-0 z-50 lg:static lg:inset-auto lg:z-auto flex justify-end lg:block">
            <div
              className="fixed inset-0 bg-black/30 backdrop-blur-[1px] lg:hidden"
              onClick={() => setShowInspector(false)}
            />
            <aside className="relative z-10 w-80 max-w-[88vw] lg:w-72 xl:w-76 h-full shrink-0 flex flex-col divide-y divide-slate-100 dark:divide-zinc-800/80 overflow-y-auto bg-white dark:bg-[#0b0c10] lg:border-l lg:border-slate-100 dark:lg:border-zinc-800/80 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl lg:shadow-none">
              <div className="flex items-center justify-between lg:hidden pb-2.5">
                <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200">Inspector</span>
                <button
                  type="button"
                  onClick={() => setShowInspector(false)}
                  aria-label="Close inspector"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Session Quota Guard */}
              <div className="py-3 first:pt-1 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-zinc-100">
                    <Database className="w-3.5 h-3.5 text-slate-400" />
                    <span>Quota Guard</span>
                  </div>
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-900 text-slate-600 dark:text-zinc-400">
                    Optimized
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-xs">
                  <div className="p-2 rounded-lg border border-slate-100 dark:border-zinc-800/80 bg-white dark:bg-zinc-900/40">
                    <div className="text-[10px] text-slate-400">D1 Reads</div>
                    <div className="font-semibold text-slate-900 dark:text-white tabular-nums">{sessionTotals.d1}</div>
                  </div>
                  <div className="p-2 rounded-lg border border-slate-100 dark:border-zinc-800/80 bg-white dark:bg-zinc-900/40">
                    <div className="text-[10px] text-slate-400">DO Calls</div>
                    <div className="font-semibold text-slate-900 dark:text-white tabular-nums">{sessionTotals.do}</div>
                  </div>
                  <div className="p-2 rounded-lg border border-slate-100 dark:border-zinc-800/80 bg-white dark:bg-zinc-900/40">
                    <div className="text-[10px] text-slate-400">Firebase</div>
                    <div className="font-semibold text-slate-900 dark:text-white tabular-nums">{sessionTotals.fs}</div>
                  </div>
                  <div className="p-2 rounded-lg border border-slate-100 dark:border-zinc-800/80 bg-white dark:bg-zinc-900/40">
                    <div className="text-[10px] text-slate-400">AI Tokens</div>
                    <div className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {sessionTotals.tokens.toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>

              {/* Warm Knowledge Inventory */}
              <div className="py-3 space-y-2 text-xs">
                <div className="font-semibold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-slate-400" />
                  <span>Knowledge Index</span>
                </div>
                <div className="space-y-1.5 text-slate-600 dark:text-zinc-300">
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Batches</span>
                    <span className="font-medium text-slate-900 dark:text-zinc-100 tabular-nums">
                      {Math.max(batches.length, digestRes?.digest?.batches.length || 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Videos</span>
                    <span className="font-medium text-slate-900 dark:text-zinc-100 tabular-nums">
                      {Math.max(
                        lectures.length,
                        (digestRes?.digest?.batches || []).reduce((s, b) => s + (b.videosCount || 0), 0)
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Cached Cohorts</span>
                    <span className="font-medium text-slate-900 dark:text-zinc-100 tabular-nums">
                      {Object.keys(cloudCohortAttemptsMap).filter((k) => !k.endsWith('__guests')).length}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Pending Resets</span>
                    <span className="font-medium text-slate-900 dark:text-zinc-100 tabular-nums">{pendingResetRequests.length}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Live Classes</span>
                    <span className="font-medium text-slate-900 dark:text-zinc-100 tabular-nums">{digestRes?.digest?.liveSessionsActive ?? 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Google Sheets</span>
                    <span
                      className={`font-medium ${
                        digestRes?.digest?.appsScriptConfigured ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600'
                      }`}
                    >
                      {digestRes?.digest?.appsScriptConfigured ? 'Connected' : 'Check Config'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Pinned Prompts */}
              <div className="py-3 space-y-2 flex-1 min-h-0 flex flex-col">
                <div className="font-semibold text-xs text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                  <Pin className="w-3.5 h-3.5 text-slate-400" />
                  <span>Pinned Queries</span>
                </div>
                {pinnedPrompts.length === 0 ? (
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Pin any sent prompt to save quick 1-click reports here.
                  </p>
                ) : (
                  <div className="space-y-1.5 overflow-y-auto">
                    {pinnedPrompts.map((p, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-1.5 p-2 rounded-lg border border-slate-100 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 hover:bg-slate-50 dark:hover:bg-zinc-900 transition"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                              setShowInspector(false);
                            }
                            handleSendPrompt(p);
                          }}
                          className="text-left text-xs text-slate-700 dark:text-zinc-200 hover:text-slate-900 dark:hover:text-white line-clamp-2 flex-1"
                        >
                          {p}
                        </button>
                        <button
                          type="button"
                          onClick={() => savePinned(pinnedPrompts.filter((_, i) => i !== idx))}
                          className="text-slate-400 hover:text-rose-500 p-1 shrink-0"
                          title="Remove pin"
                          aria-label="Remove pin"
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
