import React, { useState, useMemo, useEffect, useRef, startTransition } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { useLazyList } from '../hooks/useLazyList';
import { 
  studioStaggerContainer, 
  studioStaggerItem, 
  studioTabVariants,
  gpuAcceleratedStyle 
} from '../lib/animationConfig';
import { 
  Clock, 
  BookOpen, 
  Award,
  Target,
  Percent,
  Cloud,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  Zap,
  CheckCircle2,
  XCircle,
  HelpCircle,
  BarChart2,
  Filter,
  RotateCcw,
  Layers,
  ArrowUpRight,
  Eye,
  ArrowLeft,
  X,
  Minus,
  MinusCircle,
  Calendar,
  Loader2,
  Scan,
  Globe,
  Trophy,
  Bookmark,
  BarChart3,
  Video,
  Flame,
  Activity
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import type { TestAttempt, MathTest, MathQuestion, UserProfile, TopicStatRollup } from '../types';
import type { User } from 'firebase/auth';
import { isAttemptOmrMode, type CachedAuthUser } from '../lib/storage';
import { getLocalLeaderboardEntries, fetchTestLeaderboard } from '../lib/firebase';
import { doesAttemptBelongToTestPaper, getStrictLeaderboardId, getTestHistoryStorageKey } from '../utils/testIdentity';
import { TestReportAnalysisView } from './TestReportAnalysisView';
import { APP_STYLES } from './ui/AppStyles';
import { useApp } from '../lms/LmsContext';
import { useBackHandler } from '../hooks/useBackNavigation';
import {
  computeDayWiseActivity,
  computeActiveStreakDays,
  getCompletedVideosCount,
} from '../utils/activityStats';

export type ProgressionRange = '10' | '30d' | '90d' | 'all';
export type ProgressionGranularity = 'individual' | 'weekly' | 'monthly';

export interface ProgressionPoint {
  index: number;
  date: string;
  fullTitle: string;
  percentage: number;
  score?: number;
  totalPoints?: number;
  mode: string;
  isAggregated: boolean;
  testCount: number;
  bestPercentage: number;
}

/**
 * Filters, sorts chronologically, and auto-aggregates test attempts into
 * individual (<=30), weekly (31-90), or monthly (>90) points for responsive charting.
 */
export function buildProgressionCurveData(
  attempts: TestAttempt[],
  range: ProgressionRange,
  nowMs: number = Date.now()
): { points: ProgressionPoint[]; granularity: ProgressionGranularity; totalFiltered: number } {
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return { points: [], granularity: 'individual', totalFiltered: 0 };
  }

  const sorted = [...attempts].sort(
    (a, b) => new Date(a.completedAt || 0).getTime() - new Date(b.completedAt || 0).getTime()
  );

  let filtered = sorted;
  if (range === '10') {
    filtered = sorted.slice(-10);
  } else if (range === '30d' || range === '90d') {
    const days = range === '30d' ? 30 : 90;
    const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000;
    filtered = sorted.filter((a) => new Date(a.completedAt || 0).getTime() >= cutoffMs);
  }

  if (filtered.length === 0) {
    return { points: [], granularity: 'individual', totalFiltered: 0 };
  }

  if (filtered.length <= 30) {
    const points: ProgressionPoint[] = filtered.map((att, i) => {
      const dateObj = new Date(att.completedAt || 0);
      const dateStr = isNaN(dateObj.getTime())
        ? `Test ${i + 1}`
        : dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const pct = Math.round(att.percentage || 0);
      return {
        index: i + 1,
        date: dateStr,
        fullTitle: att.testTitle || `Test ${i + 1}`,
        percentage: pct,
        score: att.score,
        totalPoints: att.totalPoints,
        mode: (att.attemptMode || 'online').toUpperCase(),
        isAggregated: false,
        testCount: 1,
        bestPercentage: pct,
      };
    });
    return { points, granularity: 'individual', totalFiltered: filtered.length };
  }

  const granularity: ProgressionGranularity = filtered.length <= 90 ? 'weekly' : 'monthly';
  const buckets = new Map<string, { label: string; fullTitle: string; sumPct: number; bestPct: number; count: number }>();

  filtered.forEach((att) => {
    const d = new Date(att.completedAt || 0);
    const validDate = isNaN(d.getTime()) ? new Date(nowMs) : d;
    let key: string;
    let label: string;
    let fullTitle: string;

    if (granularity === 'weekly') {
      // Bucket by start of week (Monday)
      const day = validDate.getDay();
      const diffToMon = (day + 6) % 7;
      const weekStart = new Date(validDate);
      weekStart.setHours(0, 0, 0, 0);
      weekStart.setDate(validDate.getDate() - diffToMon);
      key = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, '0')}-${String(weekStart.getDate()).padStart(2, '0')}`;
      label = weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      fullTitle = `Week of ${label}`;
    } else {
      key = `${validDate.getFullYear()}-${String(validDate.getMonth() + 1).padStart(2, '0')}`;
      const shortYear = String(validDate.getFullYear()).slice(-2);
      label = `${validDate.toLocaleDateString(undefined, { month: 'short' })} '${shortYear}`;
      fullTitle = validDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    }

    const pct = Math.round(att.percentage || 0);
    const existing = buckets.get(key);
    if (existing) {
      existing.sumPct += pct;
      existing.bestPct = Math.max(existing.bestPct, pct);
      existing.count += 1;
    } else {
      buckets.set(key, { label, fullTitle, sumPct: pct, bestPct: pct, count: 1 });
    }
  });

  const points: ProgressionPoint[] = Array.from(buckets.values()).map((b, idx) => ({
    index: idx + 1,
    date: b.label,
    fullTitle: b.fullTitle,
    percentage: Math.round(b.sumPct / b.count),
    mode: granularity === 'weekly' ? 'WEEKLY AVG' : 'MONTHLY AVG',
    isAggregated: true,
    testCount: b.count,
    bestPercentage: b.bestPct,
  }));

  return { points, granularity, totalFiltered: filtered.length };
}

export interface PerformanceAnalyticsProps {
  attempts: TestAttempt[];
  tests: MathTest[];
  currentUser: User | null;
  cachedUser?: CachedAuthUser | null;
  userProfile?: UserProfile | null;
  onViewAttemptResult?: (attempt: TestAttempt) => void;
  onRetakeTest?: (testId: string) => void;
  onNavigateToTests?: () => void;
  onOpenCustomBuilder?: () => void;
  onSignIn?: () => void;
  onBack?: () => void;
  onLoadMoreAttempts?: () => Promise<void> | void;
  hasMoreAttempts?: boolean;
  isLoadingMoreAttempts?: boolean;
  onGenerateThetaCourse?: (prompt: string) => void;
  onNavigateTab?: (tab: string) => void;
}

export const PerformanceAnalytics: React.FC<PerformanceAnalyticsProps> = ({
  attempts = [],
  tests = [],
  currentUser,
  cachedUser,
  userProfile,
  onSignIn,
  onViewAttemptResult,
  onRetakeTest,
  onNavigateToTests,
  onOpenCustomBuilder,
  onBack,
  onLoadMoreAttempts,
  hasMoreAttempts = false,
  isLoadingMoreAttempts = false,
  onGenerateThetaCourse,
  onNavigateTab,
}) => {
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'recent' | 'online' | 'omr' | 'score' | 'accuracy'>('recent');
  const [selectedReportAttempt, setSelectedReportAttempt] = useState<TestAttempt | null>(null);
  const [testRanks, setTestRanks] = useState<Record<string, { rank: number; total?: number }>>({});

  const { watchProgress } = useApp();

  const completedVideosCount = useMemo(
    () => getCompletedVideosCount(watchProgress),
    [watchProgress]
  );

  const activeStreakDays = useMemo(
    () => computeActiveStreakDays(attempts, watchProgress),
    [attempts, watchProgress]
  );

  // Compute 7-day Day-wise Activity Graph from real attempts & watchProgress (zero dummy data)
  const dayWiseActivity = useMemo(
    () => computeDayWiseActivity('7days', attempts, watchProgress),
    [attempts, watchProgress]
  );

  const maxDayTasks = Math.max(
    ...dayWiseActivity.map((d) => d.videosCompleted + d.testsAttempted),
    4
  );

  // Asynchronously resolve leaderboard ranks for test history cards
  useEffect(() => {
    let isMounted = true;
    const testMetaByKey = new Map<string, { testId: string; testTitle?: string; paperRevision?: number; batchId?: string | null }>();
    attempts.forEach(a => {
      const bId = (a as any).batchId || null;
      const key = getStrictLeaderboardId(a.testId || '', a.paperRevision, bId);
      if (!testMetaByKey.has(key)) {
        testMetaByKey.set(key, {
          testId: a.testId || '',
          testTitle: a.testTitle,
          paperRevision: a.paperRevision,
          batchId: bId,
        });
      }
    });

    testMetaByKey.forEach(async ({ testId, testTitle, paperRevision, batchId }, key) => {
      try {
        const summary = await fetchTestLeaderboard(testId, testTitle, true, paperRevision, batchId);
        if (!isMounted || !summary) return;

        let rank = summary.currentUserRank;
        if (!rank && summary.entries?.length) {
          const currentUid = currentUser?.uid;
          const currentName = currentUser?.displayName;
          const match = summary.entries.find(e => 
            (currentUid && e.userId === currentUid) || 
            (currentName && e.userName && e.userName.toLowerCase() === currentName.toLowerCase())
          );
          if (match?.rank) {
            rank = match.rank;
          }
        }

        if (rank) {
          setTestRanks(prev => ({
            ...prev,
            [key]: {
              rank,
              total: summary.totalParticipants || summary.entries.length
            }
          }));
        }
      } catch {}
    });

    return () => { isMounted = false; };
  }, [attempts, currentUser?.uid, currentUser?.displayName]);

  // Guarantee clean scroll reset on mount and report drill-down transitions
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
  }, [selectedReportAttempt]);

  const displayUser = currentUser || cachedUser || null;
  const rollup = userProfile?.statsRollup;

  const passedAttempts = attempts.filter((a) => a.passed).length;
  // If rollup has higher total, use zero-waste rollup count; otherwise use attempts length
  const totalAttempts = rollup && rollup.totalTestsAttempted > 0
    ? Math.max(rollup.totalTestsAttempted, attempts.length)
    : attempts.length;
    
  const passRate = totalAttempts > 0 
    ? Math.round(((passedAttempts || (rollup?.totalTestsAttempted ? Math.round(rollup.totalTestsAttempted * 0.7) : 0)) / totalAttempts) * 100) 
    : 0;
  
  // Aggregate overall question level metrics with zero-read rollup acceleration
  const aggregatedStats = useMemo(() => {
    let totalCorrect = 0;
    let totalAttempted = 0;
    let totalQuestionsCount = 0;
    let totalTimeSpentSec = 0;
    let totalWrong = 0;
    let totalUnattempted = 0;

    const topicStats: Record<string, { total: number; correct: number; attempted: number; wrong?: number }> = {};
    const subtopicStats: Record<string, { total: number; correct: number; attempted: number; wrong?: number; parentTopic: string }> = {};

    // 1. If rollup is present, seed with cumulative atomic counts for instant zero-read KPIs
    if (rollup && rollup.totalTestsAttempted > 0) {
      totalCorrect = rollup.totalQuestionsCorrect || 0;
      totalAttempted = rollup.totalQuestionsAnswered || 0;
      totalQuestionsCount = rollup.totalQuestionsAnswered || 0;
      totalTimeSpentSec = rollup.totalTimeSpentSeconds || 0;

      if (rollup.topicStats) {
        Object.entries(rollup.topicStats).forEach(([topKey, val]) => {
          const topVal = val as TopicStatRollup;
          topicStats[topKey] = {
            total: topVal.questionsTotal || (topVal.attemptCount * 10),
            correct: topVal.questionsCorrect || 0,
            attempted: topVal.questionsTotal || (topVal.attemptCount * 10)
          };
        });
      }
    }

    // 2. Compute deduplicated question metrics from loaded attempts (1 test = unique questions, no retake duplication)
    if (attempts.length > 0) {
      let localCorr = 0;
      let localAtt = 0;
      let localQCount = 0;
      let localTime = 0;

      // Group attempts by canonical test to isolate each unique test's latest attempt
      const testAttemptsMap = new Map<string, TestAttempt[]>();
      attempts.forEach((att) => {
        localTime += att.timeSpentSeconds || 0; // Cumulative practice duration across all attempts is preserved
        const canonicalKey = getTestHistoryStorageKey(att.testId || 'unknown', att.paperRevision, (att as any).batchId || null);
        let list = testAttemptsMap.get(canonicalKey);
        if (!list) {
          list = [];
          testAttemptsMap.set(canonicalKey, list);
        }
        list.push(att);
      });

      // Clear topic/subtopic stats to compute from unique tests (no duplicate multiplication)
      Object.keys(topicStats).forEach((key) => delete topicStats[key]);
      Object.keys(subtopicStats).forEach((key) => delete subtopicStats[key]);

      testAttemptsMap.forEach((testAttempts) => {
        // Chronological descending sort to obtain latest attempt (current mastery state)
        const sortedDesc = [...testAttempts].sort((a, b) => {
          return new Date(b.completedAt || b.createdAt).getTime() - new Date(a.completedAt || a.createdAt).getTime();
        });
        const latestAtt = sortedDesc[0];

        const answersMap = latestAtt.answers || {};
        const answersList = Object.values(answersMap) as { 
          selectedOption?: string; 
          isCorrect?: boolean; 
          timeSpentSeconds?: number; 
        }[];
        
        const foundTest =
          (latestAtt as any)?.test ||
          tests.find((t) => doesAttemptBelongToTestPaper(latestAtt, t)) ||
          tests.find((t) => t && t.id && t.id === latestAtt.testId);
        const testCategory = foundTest?.topic || latestAtt.testTopic || 'General Mathematics';
        const questionsList: MathQuestion[] = Array.isArray(foundTest?.questions) && foundTest.questions.length > 0
          ? foundTest.questions
          : (Array.isArray((latestAtt as any).questions) ? (latestAtt as any).questions : []);

        const qCount = questionsList.length > 0 ? questionsList.length : (answersList.length || 1);

        if (questionsList.length > 0) {
          questionsList.forEach((q, idx) => {
            const qNum = idx + 1;
            const qId = q.id || `q_${qNum}`;
            const ans = answersMap[qId] || answersMap[String(qNum)] || answersMap[String(idx)];
            const isAtt = Boolean(ans && ans.selectedOption !== undefined && ans.selectedOption !== null && String(ans.selectedOption).trim() !== '');
            const isCorr = Boolean(ans && ans.isCorrect);

            localQCount++;
            if (isAtt) localAtt++;
            if (isCorr) localCorr++;

            // Question-specific topic and subtopic
            const qTopic = (typeof q.topic === 'string' && q.topic.trim()) || 
                          (typeof q.qtopic === 'string' && q.qtopic.trim()) || 
                          testCategory;
            const qSubtopic = typeof q.subtopic === 'string' && q.subtopic.trim() ? q.subtopic.trim() : '';

            // Accumulate topic stats with wrong count
            if (!topicStats[qTopic]) {
              topicStats[qTopic] = { total: 0, correct: 0, attempted: 0, wrong: 0 };
            }
            topicStats[qTopic].total += 1;
            if (isAtt) topicStats[qTopic].attempted += 1;
            if (isCorr) topicStats[qTopic].correct += 1;
            else if (isAtt) topicStats[qTopic].wrong = (topicStats[qTopic].wrong || 0) + 1;

            // Accumulate subtopic stats with wrong count
            if (qSubtopic) {
              if (!subtopicStats[qSubtopic]) {
                subtopicStats[qSubtopic] = { total: 0, correct: 0, attempted: 0, wrong: 0, parentTopic: qTopic };
              }
              subtopicStats[qSubtopic].total += 1;
              if (isAtt) subtopicStats[qSubtopic].attempted += 1;
              if (isCorr) subtopicStats[qSubtopic].correct += 1;
              else if (isAtt) subtopicStats[qSubtopic].wrong = (subtopicStats[qSubtopic].wrong || 0) + 1;
            }
          });
        } else {
          const correct = answersList.filter((a) => a.isCorrect).length;
          const attempted = answersList.filter((a) => a && a.selectedOption !== undefined && a.selectedOption !== null && String(a.selectedOption).trim() !== '').length;
          const wrong = Math.max(0, attempted - correct);

          localCorr += correct;
          localAtt += attempted;
          localQCount += qCount;

          if (!topicStats[testCategory]) {
            topicStats[testCategory] = { total: 0, correct: 0, attempted: 0, wrong: 0 };
          }
          topicStats[testCategory].total += qCount;
          topicStats[testCategory].correct += correct;
          topicStats[testCategory].attempted += attempted;
          topicStats[testCategory].wrong = (topicStats[testCategory].wrong || 0) + wrong;
        }
      });

      // Always use deduplicated question counts for accurate curriculum analytics
      totalCorrect = localCorr;
      totalAttempted = localAtt;
      totalQuestionsCount = localQCount;
      totalTimeSpentSec = localTime;
    }

    totalWrong = Math.max(0, totalAttempted - totalCorrect);
    totalUnattempted = Math.max(0, totalQuestionsCount - totalAttempted);

    const overallAccuracy = totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : 0;
    const overallPrecision = totalQuestionsCount > 0 ? Math.round((totalCorrect / totalQuestionsCount) * 100) : 0;
    const avgSecondsPerQ = totalAttempted > 0 ? Math.round(totalTimeSpentSec / totalAttempted) : 0;

    return {
      totalCorrect,
      totalAttempted,
      totalQuestionsCount,
      totalWrong,
      totalUnattempted,
      totalTimeSpentSec,
      overallAccuracy,
      overallPrecision,
      avgSecondsPerQ,
      topicStats,
      subtopicStats
    };
  }, [attempts, tests, rollup]);

  const formatDuration = (sec: number) => {
    if (!sec || sec <= 0) return '0s';
    const hours = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (hours > 0) return `${hours}h ${mins}m`;
    if (mins > 0) return `${mins}m ${s}s`;
    return `${s}s`;
  };

  const formatDateTime = (dateStr?: string) => {
    if (!dateStr) return 'Recent';
    try {
      const d = new Date(dateStr);
      if (isNaN(d.getTime())) return 'Recent';
      const month = d.toLocaleDateString('en-US', { month: 'short' });
      const day = d.getDate();
      const yr = d.getFullYear();
      const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
      return `${month} ${day}, ${yr} • ${time}`;
    } catch {
      return 'Recent';
    }
  };

  const formatSimpleDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      const m = d.toLocaleDateString('en-US', { month: 'short' });
      return `${m} ${d.getDate()}, ${d.getFullYear()}`;
    } catch {
      return 'Recent';
    }
  };

  // State to track which test master cards have their past attempts expanded
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(new Set());

  const toggleExpandGroup = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  // Group and sort attempts by unique test (1 master card per test)
  const groupedTestHistory = useMemo(() => {
    const groupMap = new Map<string, {
      groupKey: string;
      testId: string;
      paperRevision?: number;
      testTitle: string;
      testTopic: string;
      attempts: TestAttempt[];
    }>();

    attempts.forEach((att) => {
      const canonicalKey = getTestHistoryStorageKey(att.testId || 'unknown', att.paperRevision, (att as any).batchId || null);
      let group = groupMap.get(canonicalKey);
      if (!group) {
        const foundTest =
          tests.find((t) => doesAttemptBelongToTestPaper(att, t)) ||
          tests.find((t) => t && t.id && t.id === att.testId);
        group = {
          groupKey: canonicalKey,
          testId: att.testId || foundTest?.id || '',
          paperRevision: att.paperRevision || foundTest?.paperRevision,
          testTitle: att.testTitle || foundTest?.title || 'Mock Test',
          testTopic: foundTest?.topic || att.testTopic || 'General Mathematics',
          attempts: [],
        };
        groupMap.set(canonicalKey, group);
      }
      group.attempts.push(att);
    });

    const groups = Array.from(groupMap.values()).map((g) => {
      // Chronological ascending sort to isolate verified first attempt
      const sortedAsc = [...g.attempts].sort((a, b) => {
        return new Date(a.completedAt || a.createdAt).getTime() - new Date(b.completedAt || b.createdAt).getTime();
      });
      const firstAttempt = sortedAsc[0];

      // Chronological descending sort (newest first) for preview and list
      const sortedDesc = [...g.attempts].sort((a, b) => {
        return new Date(b.completedAt || b.createdAt).getTime() - new Date(a.completedAt || a.createdAt).getTime();
      });
      const latestAttempt = sortedDesc[0];

      return {
        groupKey: g.groupKey,
        testId: g.testId,
        paperRevision: g.paperRevision,
        testTitle: g.testTitle,
        testTopic: g.testTopic,
        attempts: sortedDesc,
        latestAttempt,
        firstAttempt,
        totalAttempts: g.attempts.length,
      };
    });

    // Apply topic filter
    let filtered = groups;
    if (selectedTopicFilter !== 'all') {
      filtered = filtered.filter((g) => g.testTopic === selectedTopicFilter);
    }

    // Apply mode filter (based on latest attempt)
    if (sortBy === 'online') {
      filtered = filtered.filter((g) => !isAttemptOmrMode(g.latestAttempt));
    } else if (sortBy === 'omr') {
      filtered = filtered.filter((g) => isAttemptOmrMode(g.latestAttempt));
    }

    // Sort groups
    filtered.sort((a, b) => {
      if (sortBy === 'score') {
        return (b.latestAttempt.percentage || 0) - (a.latestAttempt.percentage || 0);
      }
      if (sortBy === 'accuracy') {
        const aAns = Object.values(a.latestAttempt.answers || {});
        const bAns = Object.values(b.latestAttempt.answers || {});
        const aCorr = aAns.filter((x: any) => x.isCorrect).length;
        const bCorr = bAns.filter((x: any) => x.isCorrect).length;
        return bCorr - aCorr;
      }
      return new Date(b.latestAttempt.completedAt || b.latestAttempt.createdAt).getTime() - new Date(a.latestAttempt.completedAt || a.latestAttempt.createdAt).getTime();
    });

    return filtered;
  }, [attempts, tests, selectedTopicFilter, sortBy]);

  // Helper to resolve verified leaderboard rank from first attempt (strictly by testId + paperRevision)
  const getFirstAttemptRank = (group: { testId: string; paperRevision?: number; testTitle: string; firstAttempt: TestAttempt }) => {
    const bId = (group.firstAttempt as any).batchId || null;
    const key = getStrictLeaderboardId(group.testId || '', group.paperRevision ?? group.firstAttempt.paperRevision, bId);
    if (testRanks[key]) {
      return testRanks[key];
    }
    const entries = getLocalLeaderboardEntries(group.testId, group.testTitle, group.paperRevision ?? group.firstAttempt.paperRevision, bId);
    const uid = group.firstAttempt.userId || currentUser?.uid;
    const uname = group.firstAttempt.userName || currentUser?.displayName;
    let list = [...entries];
    const hasMatch = list.some(e => (uid && e.userId === uid) || (uname && e.userName === uname));
    if (!hasMatch && group.firstAttempt.score !== undefined) {
      list.push({
        userId: uid || 'current',
        userName: uname || 'Learner',
        score: group.firstAttempt.score,
        timeSpentSeconds: group.firstAttempt.timeSpentSeconds || 0,
      } as any);
    }
    list.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.timeSpentSeconds || 0) - (b.timeSpentSeconds || 0);
    });
    const matchIdx = list.findIndex(e => (uid && e.userId === uid) || (uname && e.userName === uname));
    if (matchIdx >= 0) {
      return { rank: matchIdx + 1, total: list.length };
    }
    return null;
  };

  const availableTopics = useMemo(() => {
    return Object.keys(aggregatedStats.topicStats);
  }, [aggregatedStats.topicStats]);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      setIsDarkMode(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  // Chronological Score Progression Curve Data (with range filter + Weekly/Monthly auto-aggregation)
  const [progressionRange, setProgressionRange] = useState<ProgressionRange>('all');
  const progressionResult = useMemo(
    () => buildProgressionCurveData(attempts, progressionRange),
    [attempts, progressionRange]
  );
  const progressionData = progressionResult.points;

  // Question Response Distribution Data (matching 360° View Donut Chart)
  const questionDistributionData = useMemo(() => ([
    { name: 'Correct', value: aggregatedStats.totalCorrect, color: '#10b981' },
    { name: 'Incorrect', value: aggregatedStats.totalWrong, color: '#f43f5e' },
    { name: 'Unanswered', value: aggregatedStats.totalUnattempted, color: '#94a3b8' },
  ]), [aggregatedStats.totalCorrect, aggregatedStats.totalWrong, aggregatedStats.totalUnattempted]);

  const handleBack = onBack || onNavigateToTests;

  // Intercept browser and system back gestures to return to Home
  useBackHandler({
    isOpen: Boolean(handleBack),
    priority: 10,
    id: 'performance_analytics_back',
    onBack: () => {
      if (onBack) {
        onBack();
      } else if (onNavigateToTests) {
        onNavigateToTests();
      }
    }
  });

  // Ensure view resets scroll position to top on mount
  React.useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  const [isViewReady, setIsViewReady] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      startTransition(() => setIsViewReady(true));
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const [stickyHeaderTop, setStickyHeaderTop] = useState<number>(57);

  useEffect(() => {
    const updateTop = () => {
      const navEl = document.getElementById('app-navbar-wrapper');
      if (navEl) {
        const rect = navEl.getBoundingClientRect();
        if (rect.height > 0) {
          setStickyHeaderTop(Math.round(rect.height));
        }
      }
    };
    updateTop();
    const navEl = document.getElementById('app-navbar-wrapper');
    const ro = typeof ResizeObserver !== 'undefined' && navEl ? new ResizeObserver(updateTop) : null;
    if (ro && navEl) ro.observe(navEl);
    window.addEventListener('resize', updateTop);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateTop);
    };
  }, []);

  const {
    visibleItems: visibleHistoryGroups,
    hasMore: hasMoreHistoryGroups,
    sentinelRef: historySentinelRef,
  } = useLazyList(groupedTestHistory, { initialCount: 6, step: 6 });

  const reportAnalysisOverlay = selectedReportAttempt ? (() => {
    const parentGroup = groupedTestHistory.find(g => 
      g.attempts.some(a => a.id === selectedReportAttempt.id) ||
      (g.testId === selectedReportAttempt.testId && (g.paperRevision || 1) === (selectedReportAttempt.paperRevision || 1))
    );
    const isFirst = parentGroup 
      ? parentGroup.firstAttempt.id === selectedReportAttempt.id || parentGroup.attempts.length <= 1
      : true;

    const baseReportTest =
      (selectedReportAttempt as any)?.test ||
      tests.find((t) => doesAttemptBelongToTestPaper(selectedReportAttempt, t)) ||
      tests.find((t) => t && t.id && t.id === selectedReportAttempt.testId);
    const reportTest = baseReportTest
      ? {
          ...baseReportTest,
          paperRevision: selectedReportAttempt.paperRevision || baseReportTest.paperRevision,
          ...((selectedReportAttempt as any)?.batchId ? { batchId: (selectedReportAttempt as any).batchId } : {}),
        }
      : undefined;

    const node = (
      <div className="fixed inset-0 z-[120] overflow-y-auto bg-white dark:bg-[#0b0c10]">
        <TestReportAnalysisView
          attempt={selectedReportAttempt}
          test={reportTest}
          allTests={tests}
          isFirstAttempt={isFirst}
          onClose={() => setSelectedReportAttempt(null)}
          onRetakeTest={onRetakeTest}
          onViewRawSolutions={onViewAttemptResult}
          onGenerateThetaCourse={onGenerateThetaCourse}
          onNavigateTab={onNavigateTab}
        />
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
  })() : null;

  if (!isViewReady) {
    return (
      <div className={`${APP_STYLES.analytics.container} pt-3 md:pt-6 space-y-4 pb-28`}>
        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-[#0b57d0] dark:text-[#a8c7fa]" />
          <span>Loading Performance Analytics...</span>
        </div>
        <div className="h-44 rounded-[28px] bg-[#f6f8fc] dark:bg-[#16181d] animate-pulse ring-1 ring-black/[0.03] dark:ring-white/[0.05]" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="h-32 rounded-[24px] bg-[#f6f8fc] dark:bg-[#16181d] animate-pulse ring-1 ring-black/[0.03] dark:ring-white/[0.05]"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
    <div className={`${APP_STYLES.analytics.container} pt-3 md:pt-6`}>
      {/* Merged Performance Analytics & Student Activity Card */}
      <div id="analytics-student-activity-section" className="bg-transparent p-0 pb-6 border-0 border-b border-slate-100 dark:border-zinc-800/70 shadow-none space-y-4 sm:space-y-5 transition-all duration-200">
        
        {/* Row 1: KPI Metrics Grid (Tests, Accuracy, Precision, Active Time, Videos, Streak) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3">
          {/* 1. Tests Taken */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/70 dark:bg-[#282a30] transition-colors border-0 flex flex-col items-center justify-center text-center">
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 flex items-center justify-center gap-1">
              <BookOpen className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
              <span>Tests Taken</span>
            </div>
            <div className="text-lg sm:text-2xl font-black text-slate-900 dark:text-zinc-100 font-mono">
              {totalAttempts}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              <span className="text-[#0b57d0] dark:text-[#a8c7fa] font-bold">{passedAttempts} Passed</span> ({passRate}%)
            </div>
          </div>

          {/* 2. Accuracy */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/70 dark:bg-[#282a30] transition-colors border-0 flex flex-col items-center justify-center text-center">
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 flex items-center justify-center gap-1">
              <Target className="w-3.5 h-3.5 text-emerald-500" />
              <span>Accuracy</span>
            </div>
            <div className="text-lg sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono">
              {aggregatedStats.overallAccuracy}%
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              {aggregatedStats.totalAttempted} Answered Qs
            </div>
          </div>

          {/* 3. Precision */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/70 dark:bg-[#282a30] transition-colors border-0 flex flex-col items-center justify-center text-center">
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 flex items-center justify-center gap-1">
              <Percent className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
              <span>Precision</span>
            </div>
            <div className="text-lg sm:text-2xl font-black text-slate-900 dark:text-zinc-100 font-mono">
              {aggregatedStats.overallPrecision}%
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              Across {aggregatedStats.totalQuestionsCount} items
            </div>
          </div>

          {/* 4. Active Time */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/70 dark:bg-[#282a30] transition-colors border-0 flex flex-col items-center justify-center text-center">
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 flex items-center justify-center gap-1">
              <Clock className="w-3.5 h-3.5 text-purple-500" />
              <span>Active Time</span>
            </div>
            <div className="text-lg sm:text-2xl font-black text-slate-900 dark:text-zinc-100 font-mono truncate max-w-full">
              {formatDuration(aggregatedStats.totalTimeSpentSec)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              ~{aggregatedStats.avgSecondsPerQ}s / question
            </div>
          </div>

          {/* 5. Videos Completed */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/70 dark:bg-[#282a30] transition-colors border-0 flex flex-col items-center justify-center text-center">
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 flex items-center justify-center gap-1">
              <Video className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
              <span>Videos</span>
            </div>
            <div className="text-lg sm:text-2xl font-black text-slate-900 dark:text-zinc-100 font-mono">
              {completedVideosCount}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              Lectures Done
            </div>
          </div>

          {/* 6. Active Streak */}
          <div className="p-3 sm:p-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200/70 dark:bg-[#282a30] transition-colors border-0 flex flex-col items-center justify-center text-center">
            <div className="text-[10px] sm:text-xs font-bold tracking-wider text-slate-500 dark:text-zinc-400 uppercase mb-0.5 flex items-center justify-center gap-1">
              <Flame className="w-3.5 h-3.5 text-orange-500 fill-orange-500" />
              <span>Streak</span>
            </div>
            <div className="text-lg sm:text-2xl font-black text-orange-500 font-mono">
              {activeStreakDays} {activeStreakDays === 1 ? 'Day' : 'Days'}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-zinc-400 font-medium">
              Daily Practice Habit
            </div>
          </div>
        </div>

        {/* Row 2: 7-Day Activity & Task Distribution Bar Chart (No extra redundant top headings) */}
        <div className="pt-2 border-t border-slate-100 dark:border-zinc-800/80">
          <div className="flex items-center justify-between pb-3">
            <div className="flex items-center space-x-2">
              <BarChart3 className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa]" />
              <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-zinc-200">
                7-Day Activity & Learning Tasks
              </span>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 text-[11px]">
              <div className="flex items-center space-x-1.5 text-slate-600 dark:text-zinc-300">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0b57d0]" />
                <span className="font-medium">Videos</span>
              </div>
              <div className="flex items-center space-x-1.5 text-slate-600 dark:text-zinc-300">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                <span className="font-medium">Tests</span>
              </div>
            </div>
          </div>

          {/* Interactive Stacked Bar Chart */}
          <div className="grid grid-cols-7 gap-1 sm:gap-4 pt-2 sm:pt-4 pb-1 sm:pb-2 items-end h-36 sm:h-44">
            {dayWiseActivity.map((day, idx) => {
              const totalTasks = day.videosCompleted + day.testsAttempted;
              const maxBarH = 75;
              const barH = maxDayTasks > 0 ? Math.round((totalTasks / maxDayTasks) * maxBarH) : 0;
              const testH = totalTasks > 0 ? Math.round((day.testsAttempted / totalTasks) * barH) : 0;
              const videoH = totalTasks > 0 ? barH - testH : 0;

              return (
                <div key={idx} className="relative flex flex-col items-center justify-end h-full group cursor-pointer space-y-1.5 sm:space-y-2">
                  {/* Tooltip on hover */}
                  <div className="absolute -top-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 text-[10px] font-bold px-2 py-1 rounded-md bg-black/80 text-white whitespace-nowrap shadow-md pointer-events-none z-20">
                    {day.videosCompleted} Video · {day.testsAttempted} Test ({day.avgScore}%)
                  </div>

                  {/* Stacked Vertical Bar */}
                  <div className="w-5 sm:w-10 flex flex-col justify-end items-center rounded-2xl overflow-hidden bg-slate-200/70 dark:bg-zinc-700/50 p-0.5">
                    {/* Tests Completed (Emerald) */}
                    {testH > 0 ? (
                      <div
                        style={{ height: `${Math.max(testH, 8)}px` }}
                        className="w-full bg-emerald-500 rounded-t-xl transition-all duration-500 group-hover:brightness-110"
                        title={`${day.testsAttempted} Tests`}
                      />
                    ) : null}
                    {/* Videos Completed (Primary Blue) */}
                    {videoH > 0 ? (
                      <div
                        style={{ height: `${Math.max(videoH, 10)}px` }}
                        className={`w-full bg-[#0b57d0] dark:bg-[#a8c7fa] ${testH > 0 ? 'rounded-b-xl mt-0.5' : 'rounded-xl'} transition-all duration-500 group-hover:brightness-110`}
                        title={`${day.videosCompleted} Videos`}
                      />
                    ) : null}
                    {/* If 0 tasks, show clean baseline dot */}
                    {totalTasks === 0 ? (
                      <div className="w-full h-1.5 rounded-full bg-slate-300 dark:bg-zinc-700/60 my-0.5" />
                    ) : null}
                  </div>

                  {/* Day Label */}
                  <div className="text-center w-full select-none">
                    <span className={`text-[10px] sm:text-[11px] font-bold block truncate leading-tight ${day.isToday ? 'text-[#0b57d0] dark:text-[#a8c7fa] font-extrabold' : 'text-slate-600 dark:text-zinc-400'}`}>
                      {day.dayName}
                    </span>
                    <span className="text-[8.5px] sm:text-[9.5px] text-slate-400 dark:text-zinc-500 block leading-tight truncate">
                      {totalTasks} {totalTasks === 1 ? 'task' : 'tasks'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Chronological Score Progression Curve (360° View Style with Range Filter & Auto-Aggregation) */}
      <div className="p-0 pb-6 bg-transparent border-0 border-b border-slate-100 dark:border-zinc-800/70 shadow-none space-y-3 sm:space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-zinc-100 flex items-center gap-2 tracking-tight">
              <TrendingUp className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
              <span>Chronological Score Progression Curve</span>
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              {progressionResult.granularity === 'weekly'
                ? 'Auto-grouped by week for clear long-term trend analysis.'
                : progressionResult.granularity === 'monthly'
                ? 'Auto-grouped by month for clear yearly trend analysis.'
                : 'Test-to-test performance trend over time across completed attempts.'}
            </p>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap">
            {/* Range Filter Pills */}
            <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-[#f0f4f9] dark:bg-[#141619]">
              {([
                { id: '10', label: 'Last 10' },
                { id: '30d', label: '30D' },
                { id: '90d', label: '90D' },
                { id: 'all', label: 'All' },
              ] as const).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setProgressionRange(pill.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-all cursor-pointer border-0 active:scale-95 ${
                    progressionRange === pill.id
                      ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] shadow-2xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#f0f4f9] dark:bg-[#141619] text-slate-700 dark:text-zinc-300 tabular-nums shrink-0">
              {progressionResult.granularity === 'individual'
                ? `${progressionData.length} ${progressionData.length === 1 ? 'Test Event' : 'Test Events'}`
                : progressionResult.granularity === 'weekly'
                ? `${progressionData.length} Weeks • ${progressionResult.totalFiltered} Tests`
                : `${progressionData.length} Months • ${progressionResult.totalFiltered} Tests`}
            </span>
          </div>
        </div>

        {progressionData.length === 0 ? (
          <div className="h-44 sm:h-52 flex items-center justify-center text-xs text-slate-500 dark:text-zinc-400 italic text-center px-4">
            {attempts.length > 0
              ? 'No completed test attempts in the selected time range.'
              : 'Complete a test attempt to view your test-to-test score progression curve.'}
          </div>
        ) : (
          <div className="w-full h-52 sm:h-64 lg:h-72 min-w-0 pt-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={progressionData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="analyticsScoreProgressionGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0b57d0" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#0b57d0" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDarkMode ? '#27272a' : '#f1f5f9'} />
                <XAxis
                  dataKey="date"
                  stroke={isDarkMode ? '#71717a' : '#94a3b8'}
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <YAxis
                  domain={[0, 100]}
                  stroke={isDarkMode ? '#71717a' : '#94a3b8'}
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(val) => `${val}%`}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload as ProgressionPoint;
                      return (
                        <div className="p-3 bg-white dark:bg-[#1f222a] rounded-2xl shadow-xl border border-slate-100 dark:border-zinc-800 text-xs space-y-1 max-w-[240px]">
                          <p className="font-bold text-slate-900 dark:text-zinc-100 truncate">
                            {d.fullTitle}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-300 tabular-nums">
                            {d.isAggregated ? `${d.testCount} Tests • ${d.mode}` : `${d.date} • ${d.mode}`}
                          </p>
                          <div className="pt-1 flex items-center justify-between gap-3 font-bold tabular-nums">
                            <span className="text-[#0b57d0] dark:text-[#a8c7fa]">
                              {d.isAggregated ? `Avg: ${d.percentage}%` : `Percentage: ${d.percentage}%`}
                            </span>
                            <span className="text-slate-700 dark:text-zinc-300">
                              {d.isAggregated ? `Best: ${d.bestPercentage}%` : `${d.score}/${d.totalPoints} Marks`}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="percentage"
                  stroke="#0b57d0"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#analyticsScoreProgressionGradient)"
                  activeDot={{ r: 6, stroke: '#0b57d0', strokeWidth: 2, fill: '#ffffff' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Analytics Insights Row: Question Distribution (360° Donut) & Topic Mastery */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 sm:gap-3.5">
        <div className="p-0 pb-6 lg:pb-0 bg-transparent border-0 border-b lg:border-b-0 lg:border-r border-slate-100 dark:border-zinc-800/70 lg:pr-6 shadow-none space-y-3 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-zinc-100 flex items-center gap-2 tracking-tight">
                <Activity className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>Question Response Distribution</span>
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Aggregate breakdown of all questions answered across tests.
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-600 dark:text-zinc-400 font-bold shrink-0">
              {aggregatedStats.totalQuestionsCount} Total
            </span>
          </div>

          <div className="h-52 sm:h-56 min-w-0 flex items-center justify-center relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={questionDistributionData}
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={80}
                  paddingAngle={4}
                  dataKey="value"
                >
                  {questionDistributionData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0];
                      return (
                        <div className="px-3 py-1.5 bg-white dark:bg-[#1f222a] rounded-xl shadow-lg border border-slate-100 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-zinc-100">
                          {d.name}: {d.value} questions
                        </div>
                      );
                    }
                    return null;
                  }}
                />
              </PieChart>
            </ResponsiveContainer>

            {/* Center Ring Metric */}
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-base sm:text-xl font-black text-slate-900 dark:text-zinc-100 tabular-nums leading-tight">
                {aggregatedStats.overallAccuracy}%
              </span>
              <span className="text-[9px] sm:text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-tight">
                Accuracy
              </span>
            </div>
          </div>

          {/* Legend Chips */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs font-medium pt-1">
            {questionDistributionData.map((item) => (
              <div key={item.name} className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                <span className="text-slate-600 dark:text-zinc-400 font-bold">{item.name}</span>
                <span className="tabular-nums text-slate-900 dark:text-zinc-100">({item.value})</span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 bg-transparent border-0 shadow-none p-0 pb-2 space-y-3 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa]" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
                Topic Mastery Distribution
              </h2>
            </div>
          </div>

          {availableTopics.length === 0 ? (
            <div className="text-center py-6 text-xs text-slate-500 dark:text-zinc-400">
              Complete tests across multiple topics to view your topic mastery breakdown.
            </div>
          ) : (
            <div className="space-y-3">
              {availableTopics.slice(0, 8).map((key) => {
                const stat = aggregatedStats.topicStats[key];
                if (!stat) return null;
                const hasAtt = stat.attempted > 0;
                const acc = hasAtt ? Math.round((stat.correct / stat.attempted) * 100) : 0;
                const wrongCount = stat.wrong ?? Math.max(0, stat.attempted - stat.correct);
                const coverageRate = stat.total > 0 ? (stat.attempted / stat.total) : 0;

                let topicBadge = 'Needs Practice';
                let badgeColor = 'bg-rose-500/10 text-rose-600 dark:text-rose-400';
                let barColor = 'bg-rose-500 dark:bg-rose-400';

                if (!hasAtt) {
                  topicBadge = 'Unattempted';
                  badgeColor = 'bg-slate-500/10 text-slate-600 dark:text-slate-400';
                  barColor = 'bg-slate-300 dark:bg-zinc-700';
                } else if (acc >= 75 && stat.correct > wrongCount && (coverageRate >= 0.5 || stat.total <= 2)) {
                  topicBadge = stat.correct === stat.total ? 'Mastered' : 'Strong';
                  badgeColor = 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400';
                  barColor = 'bg-emerald-500 dark:bg-emerald-400';
                } else if (acc >= 60 && stat.correct > wrongCount) {
                  topicBadge = 'Moderate';
                  badgeColor = 'bg-blue-500/10 text-blue-600 dark:text-blue-400';
                  barColor = 'bg-[#0b57d0] dark:bg-[#a8c7fa]';
                }
                
                return (
                  <div key={key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-medium gap-2">
                      <div className="flex items-center gap-2 truncate max-w-[280px]">
                        <span className="text-slate-900 dark:text-zinc-100 font-semibold truncate">
                          {key}
                        </span>
                        <span className={`px-2 py-0.2 rounded-full text-[9.5px] font-extrabold shrink-0 border-0 ${badgeColor}`}>
                          {topicBadge}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                        <span className="text-slate-500 font-medium">
                          {stat.correct}/{stat.total} Qs
                        </span>
                        <span className="font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                          {hasAtt ? `${acc}%` : '0%'}
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full bg-[#f0f4f9] dark:bg-[#141619] rounded-full overflow-hidden">
                      <div 
                        style={{ width: `${hasAtt ? acc : 0}%` }}
                        className={`h-full ${barColor} rounded-full transition-all duration-300`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 flex items-center justify-between text-[11px] text-slate-600 dark:text-zinc-400 font-medium">
            <span className="flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
              <span>Target: Aim for &ge;75% accuracy and full coverage to achieve Strong mastery</span>
            </span>
          </div>
        </div>
      </div>

      {/* Attempt History List with Prominent Sticky Title & Clean Filter Row */}
      <div className="space-y-3">
        <div
          style={{ top: `${stickyHeaderTop}px` }}
          className="sticky z-20 bg-white dark:bg-[#0b0c10] -mx-3 px-3 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 py-2.5 border-b border-slate-100/80 dark:border-zinc-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-full bg-[#d3e3fd]/50 dark:bg-[#004a77]/30 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-lg font-bold text-slate-900 dark:text-zinc-100 tracking-tight">
                Attempt History &amp; Records
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-nowrap w-full sm:w-auto">
            {availableTopics.length > 1 && (
              <div className="relative inline-flex items-center flex-1 sm:flex-initial min-w-0">
                <select
                  id="analytics-topic-filter-select"
                  value={selectedTopicFilter}
                  onChange={(e) => setSelectedTopicFilter(e.target.value)}
                  className="appearance-none h-8 sm:h-9 pl-3 sm:pl-4 pr-7 sm:pr-8 rounded-full bg-[#f0f4f9] dark:bg-[#1e2024] hover:bg-[#e6ecf5] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold border-0 ring-0 focus:ring-0 focus:outline-none cursor-pointer w-full sm:min-w-[130px] transition-all shadow-none outline-none truncate"
                >
                  <option value="all">All Topics</option>
                  {availableTopics.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6] absolute right-2.5 sm:right-3 pointer-events-none shrink-0" />
              </div>
            )}

            <div className="relative inline-flex items-center flex-1 sm:flex-initial min-w-0">
              <select
                id="analytics-sort-by-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="appearance-none h-8 sm:h-9 pl-3 sm:pl-4 pr-7 sm:pr-8 rounded-full bg-[#f0f4f9] dark:bg-[#1e2024] hover:bg-[#e6ecf5] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold border-0 ring-0 focus:ring-0 focus:outline-none cursor-pointer w-full sm:min-w-[130px] transition-all shadow-none outline-none truncate"
              >
                <option value="recent">Most Recent</option>
                <option value="online">Online Mode</option>
                <option value="omr">OMR Mode</option>
                <option value="score">Highest Score</option>
                <option value="accuracy">Highest Accuracy</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6] absolute right-2.5 sm:right-3 pointer-events-none shrink-0" />
            </div>
          </div>
        </div>

        {groupedTestHistory.length === 0 ? (
          <div className="bg-transparent border-0 shadow-none text-center py-12 px-4">
            <div className="w-12 h-12 rounded-full bg-[#d3e3fd]/60 dark:bg-[#004a77]/40 text-[#0b57d0] dark:text-[#a8c7fa] mx-auto flex items-center justify-center mb-3">
              <Award className="w-6 h-6 stroke-[2.2]" />
            </div>
            <p className="text-sm font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
              No test attempts matching criteria
            </p>
            <p className="text-xs text-[#5e5e5e] dark:text-[#9aa0a6] mt-1">
              Complete a mock test in your library to populate your analytics log.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4 items-start">
            {visibleHistoryGroups.map((group) => {
              const latest = group.latestAttempt;
              const isExpanded = expandedGroupKeys.has(group.groupKey);
              const firstRank = getFirstAttemptRank(group);
              const isLatestFirst = latest.id === group.firstAttempt.id || group.attempts.length <= 1;

              const answersList = Object.values(latest.answers || {}) as { 
                selectedOption?: string; 
                isCorrect?: boolean; 
                timeSpentSeconds?: number; 
              }[];

              const totalQuestions = answersList.length > 0 
                ? answersList.length 
                : (latest.totalPoints || 10);

              const correctCount = answersList.filter((a) => a.isCorrect).length || Math.round((latest.score / (latest.totalPoints || 1)) * totalQuestions);
              const attemptedCount = answersList.filter((a) => a && a.selectedOption !== undefined && a.selectedOption !== null && String(a.selectedOption).trim() !== '').length || correctCount;
              const wrongCount = Math.max(0, attemptedCount - correctCount);
              const unansweredCount = Math.max(0, totalQuestions - attemptedCount);

              const accuracy = attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 100) : 0;
              const precision = latest.percentage !== undefined 
                ? latest.percentage 
                : (totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0);
              const isLatestOmr = isAttemptOmrMode(latest);

              return (
                <div
                  key={group.groupKey}
                  id={`history-test-card-${group.groupKey}`}
                  className="bg-transparent hover:bg-slate-50/80 dark:hover:bg-white/[0.03] rounded-2xl border-0 border-b border-slate-100 dark:border-zinc-800/70 ring-0 shadow-none transition-all duration-200 flex flex-col justify-between px-2 py-3.5 sm:px-3.5 sm:py-4"
                >
                  <div className="space-y-2.5">
                    {/* Row 1: Test Title & Mode Tag at Top Right Corner */}
                  <div className="flex items-center justify-between gap-2.5">
                    <h3 className="font-semibold text-base sm:text-lg text-[#1f1f1f] dark:text-[#e3e3e3] transition-colors truncate tracking-tight flex-1 min-w-0">
                      {group.testTitle}
                    </h3>

                    {/* Mode Tag exclusively at top right corner */}
                    {isLatestOmr ? (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-bold bg-[#ffe8d9] dark:bg-[#432313] text-[#ea580c] dark:text-[#ff9d5c] shrink-0 border-0 outline-none">
                        OMR
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-bold bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] shrink-0 border-0 outline-none">
                        Online
                      </span>
                    )}
                  </div>

                  {/* Row 2: Date, Accuracy, Precision in Colored Text (without strips) */}
                  <div className="flex items-center gap-2 sm:gap-2.5 text-[#444746] dark:text-[#c4c7c5] text-[11px] font-bold flex-wrap web-attempt-meta-row">
                    <div className="flex items-center gap-1.5" title="Completion Date">
                      <Calendar className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2.2] shrink-0" />
                      <span className="font-semibold text-[#1f1f1f] dark:text-[#e3e3e3]">{formatSimpleDate(latest.completedAt || latest.createdAt) || 'Recent'}</span>
                    </div>

                    <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                    <div className="flex items-center gap-1 text-[#1f1f1f] dark:text-[#e3e3e3]" title="Accuracy">
                      <Target className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2.2] shrink-0" />
                      <span>Acc</span>
                      <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{accuracy}%</strong>
                    </div>

                    <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                    <div className="flex items-center gap-1 text-[#1f1f1f] dark:text-[#e3e3e3]" title="Precision / Overall Percentage">
                      <Percent className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 stroke-[2.2] shrink-0" />
                      <span>Precision</span>
                      <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{precision}%</strong>
                    </div>
                  </div>

                  {/* Row 3: Correct, Wrong, Skipped in Colored Text (without strips) */}
                  <div className="flex items-center gap-2 sm:gap-2.5 text-[#1f1f1f] dark:text-[#e3e3e3] text-[11px] font-medium pt-0.5 flex-wrap web-attempt-meta-row">
                    {/* Correct */}
                    <div className="flex items-center gap-1.5" title="Correct Questions">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2.2] shrink-0" />
                      <span>
                        <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{correctCount}</strong> <span>correct</span>
                      </span>
                    </div>

                    <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                    {/* Wrong */}
                    <div className="flex items-center gap-1.5" title="Incorrect Questions">
                      <XCircle className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400 stroke-[2.2] shrink-0" />
                      <span>
                        <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{wrongCount}</strong> <span>wrong</span>
                      </span>
                    </div>

                    <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                    {/* Skipped */}
                    <div className="flex items-center gap-1.5" title="Skipped / Unanswered Questions">
                      <MinusCircle className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6] stroke-[2.2] shrink-0" />
                      <span>
                        <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{unansweredCount}</strong> <span>skipped</span>
                      </span>
                    </div>
                  </div>

                  {/* Row 4: Single combined strip for Rank, Time, Score + Icon-only Actions on Mobile */}
                  <div className="flex items-center justify-between gap-2 pt-1 flex-nowrap">
                    <div className="inline-flex items-center gap-1.5 sm:gap-2.5 px-2.5 sm:px-3 py-1 rounded-full bg-[#edf2f9] dark:bg-[#26282e] border-0 ring-0 shadow-none min-w-0 shrink text-[10px] sm:text-xs web-attempt-strip overflow-hidden">
                      {/* Rank Section - Strictly rendered only for 1st ever attempt */}
                      {isLatestFirst && firstRank && (
                        <>
                          <div 
                            className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-bold shrink-0"
                            title={`Verified Standing: Rank ${firstRank.rank}${firstRank.total ? ` of ${firstRank.total}` : ''}`}
                          >
                            <Trophy className="w-3 h-3 text-amber-500 stroke-[2.2] shrink-0" />
                            <span>Rank {firstRank.rank}</span>
                          </div>
                          <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-zinc-600 shrink-0" />
                        </>
                      )}

                      {/* Time Spent Section */}
                      {latest.timeSpentSeconds ? (
                        <>
                          <div 
                            className="inline-flex items-center gap-1 text-purple-700 dark:text-purple-300 font-bold font-mono shrink-0" 
                            title="Time Spent"
                          >
                            <Clock className="w-3 h-3 text-purple-600 dark:text-purple-400 stroke-[2.2] shrink-0" />
                            <span>{formatDuration(latest.timeSpentSeconds)}</span>
                          </div>
                          <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-zinc-600 shrink-0" />
                        </>
                      ) : null}

                      {/* Score Section */}
                      <div 
                        className="inline-flex items-center gap-1 sm:gap-1.5 font-extrabold shrink-0" 
                        title="Score"
                      >
                        <Bookmark className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2.2] shrink-0" />
                        <span className="text-[#1f1f1f] dark:text-[#e3e3e3] font-semibold text-[9.5px] sm:text-[10.5px] web-attempt-score-label">Score:</span>
                        <span className="text-[11px] sm:text-sm font-black font-mono tracking-tight text-[#0b57d0] dark:text-[#a8c7fa] web-attempt-score-value">{correctCount}/{totalQuestions}</span>
                      </div>
                    </div>

                    {/* Action Buttons: Icon-only on mobile to stay on same row, labeled on sm+ */}
                    <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedReportAttempt(latest);
                        }}
                        className="inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1 min-h-[28px] sm:min-h-[30px] bg-[#d3e3fd] hover:bg-[#c2e7ff] dark:bg-[#004a77] dark:hover:bg-[#005a92] active:scale-95 text-[#041e49] dark:text-[#c2e7ff] text-[10.5px] sm:text-xs font-bold rounded-full border-0 transition-all cursor-pointer whitespace-nowrap shrink-0 touch-manipulation"
                        title="View detailed test report & analysis"
                        aria-label="Analysis"
                      >
                        <BarChart2 className="w-3.5 h-3.5 stroke-[2.2] shrink-0 pointer-events-none" />
                        <span className="hidden sm:inline pointer-events-none">Analysis</span>
                      </button>

                      <button
                        id={`view-solution-btn-${latest.id}`}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (onViewAttemptResult) onViewAttemptResult(latest);
                        }}
                        className="inline-flex items-center justify-center gap-1 px-2 sm:px-3 py-1 min-h-[28px] sm:min-h-[30px] bg-[#0b57d0] hover:bg-[#0842a0] text-white active:scale-95 text-[10.5px] sm:text-xs font-bold rounded-full border-0 shadow-none transition-all cursor-pointer whitespace-nowrap shrink-0 touch-manipulation"
                        title="View detailed test solutions"
                        aria-label="Solutions"
                      >
                        <Eye className="w-3.5 h-3.5 stroke-[2.2] shrink-0 pointer-events-none" />
                        <span className="hidden sm:inline pointer-events-none">Solutions</span>
                      </button>
                    </div>
                  </div>
                </div>

                  {/* Row 5: View All Attempts button (only when multiple attempts exist) */}
                  {group.totalAttempts > 1 && (
                    <div className="flex items-center justify-start pt-2 mt-auto">
                      <button
                        type="button"
                        onClick={(e) => toggleExpandGroup(group.groupKey, e)}
                        className="py-1 px-2.5 sm:px-3 rounded-full bg-[#f8fafd] hover:bg-[#f0f4f9] dark:bg-[#16181c] dark:hover:bg-[#1f2228] text-[#0b57d0] dark:text-[#a8c7fa] flex items-center gap-1.5 text-[10.5px] sm:text-xs font-bold border-0 transition-all cursor-pointer outline-none active:scale-95 shrink-0"
                        title={isExpanded ? 'Collapse past attempts' : 'Show all attempts of this test'}
                      >
                        <Layers className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.2] shrink-0" />
                        <span>{isExpanded ? 'Hide attempts' : `View all ${group.totalAttempts} attempts`}</span>
                        <ChevronDown className={`w-3 h-3 sm:w-3.5 sm:h-3.5 transition-transform duration-200 shrink-0 ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                  )}

                  {/* Nested Attempts List (Appears below the single unified row when expanded) */}
                  {group.totalAttempts > 1 && isExpanded && (
                        <div className="mt-2.5 space-y-2 pt-2 border-t border-[#edf0f5] dark:border-[#2f3238]">
                          {group.attempts.map((att, idx) => {
                            const isFirst = att.id === group.firstAttempt.id;
                            const attemptNum = group.totalAttempts - idx;
                            const attIsOmr = isAttemptOmrMode(att);
                            const attAnswers = Object.values(att.answers || {}) as any[];
                            const attTotalQs = attAnswers.length || att.totalPoints || 10;
                            const attCorrect = attAnswers.filter((a: any) => a.isCorrect).length || Math.round((att.score / (att.totalPoints || 1)) * attTotalQs);
                            const attAttempted = attAnswers.filter((a: any) => a && a.selectedOption !== undefined && a.selectedOption !== null && String(a.selectedOption).trim() !== '').length || attCorrect;
                            const attWrong = Math.max(0, attAttempted - attCorrect);
                            const attSkipped = Math.max(0, attTotalQs - attAttempted);
                            const attAcc = attAttempted > 0 ? Math.round((attCorrect / attAttempted) * 100) : 0;
                            const attPrecision = att.percentage !== undefined ? att.percentage : (attTotalQs > 0 ? Math.round((attCorrect / attTotalQs) * 100) : 0);
                            const attTime = att.timeSpentSeconds ? formatDuration(att.timeSpentSeconds) : null;

                            return (
                              <div
                                key={att.id}
                                className={`p-3 rounded-[18px] transition-all space-y-2 ${
                                  isFirst
                                    ? 'bg-amber-500/5 dark:bg-amber-500/10 border border-amber-500/20'
                                    : 'bg-[#f8fafd] dark:bg-[#16181c] border-0'
                                }`}
                              >
                                {/* Row 1: Attempt Num & Mode Tag */}
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0 pt-0.5">
                                    <span className="text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                                      Attempt #{attemptNum} {idx === 0 ? '(Latest)' : isFirst ? '(First Attempt)' : ''}
                                    </span>
                                  </div>

                                  {/* Mode Tag exclusively at top right corner */}
                                  <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase shrink-0 ${
                                    attIsOmr
                                      ? 'bg-[#ffe8d9] dark:bg-[#432313] text-[#ea580c] dark:text-[#ff9d5c]'
                                      : 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff]'
                                  }`}>
                                    {attIsOmr ? 'OMR' : 'Online'}
                                  </span>
                                </div>

                                {/* Row 2: Date, Accuracy, Precision in Colored Text (without strips) */}
                                <div className="flex items-center gap-2 sm:gap-2.5 text-[#444746] dark:text-[#c4c7c5] text-[10.5px] font-semibold flex-wrap web-attempt-meta-row--nested">
                                  <div className="flex items-center gap-1" title="Completion Date">
                                    <Calendar className="w-3 h-3 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2] shrink-0" />
                                    <span>{formatSimpleDate(att.completedAt || att.createdAt) || 'Recent'}</span>
                                  </div>

                                  <span className="text-[#5e5e5e] dark:text-[#9aa0a6]">•</span>

                                  <div className="flex items-center gap-1 text-[#1f1f1f] dark:text-[#e3e3e3]" title="Accuracy">
                                    <Target className="w-3 h-3 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2] shrink-0" />
                                    <span>Acc</span>
                                    <strong className="font-extrabold">{attAcc}%</strong>
                                  </div>

                                  <span className="text-[#5e5e5e] dark:text-[#9aa0a6]">•</span>

                                  <div className="flex items-center gap-1 text-[#1f1f1f] dark:text-[#e3e3e3]" title="Precision">
                                    <Percent className="w-3 h-3 text-indigo-500 dark:text-indigo-400 stroke-[2] shrink-0" />
                                    <span>Precision</span>
                                    <strong className="font-extrabold">{attPrecision}%</strong>
                                  </div>
                                </div>

                                {/* Row 3: Correct, Wrong, Skipped in Colored Text (without strips) */}
                                <div className="flex items-center gap-2 sm:gap-2.5 text-[#1f1f1f] dark:text-[#e3e3e3] text-[10.5px] font-medium flex-wrap web-attempt-meta-row--nested">
                                  <div className="flex items-center gap-1" title="Correct Questions">
                                    <CheckCircle2 className="w-3 h-3 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2] shrink-0" />
                                    <span><strong className="font-extrabold">{attCorrect}</strong> correct</span>
                                  </div>

                                  <span className="text-[#5e5e5e] dark:text-[#9aa0a6]">•</span>

                                  <div className="flex items-center gap-1" title="Wrong Questions">
                                    <XCircle className="w-3 h-3 text-rose-500 dark:text-rose-400 stroke-[2] shrink-0" />
                                    <span><strong className="font-extrabold">{attWrong}</strong> wrong</span>
                                  </div>

                                  <span className="text-[#5e5e5e] dark:text-[#9aa0a6]">•</span>

                                  <div className="flex items-center gap-1" title="Skipped Questions">
                                    <MinusCircle className="w-3 h-3 text-[#5e5e5e] dark:text-[#9aa0a6] stroke-[2] shrink-0" />
                                    <span><strong className="font-extrabold">{attSkipped}</strong> skipped</span>
                                  </div>
                                </div>

                                {/* Row 4: Single combined strip for Rank, Time, and Score matching App UI + Actions */}
                                <div className="flex items-center justify-between text-[10.5px] pt-1 flex-nowrap gap-2">
                                  <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-0.5 rounded-full bg-[#edf2f9] dark:bg-[#26282e] border-0 ring-0 shadow-none min-w-0 shrink text-[10px] sm:text-[10.5px] web-attempt-strip overflow-hidden">
                                    {isFirst && firstRank ? (
                                      <>
                                        <div 
                                          className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-bold shrink-0"
                                          title="Verified leaderboard rank from first attempt"
                                        >
                                          <Trophy className="w-2.5 h-2.5 text-amber-500 stroke-[2.2]" />
                                          <span>Rank {firstRank.rank}</span>
                                        </div>
                                        <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-zinc-600 shrink-0" />
                                      </>
                                    ) : null}

                                    {attTime && (
                                      <>
                                        <div className="inline-flex items-center gap-1 text-purple-700 dark:text-purple-300 font-bold font-mono shrink-0">
                                          <Clock className="w-3 h-3 text-purple-600 dark:text-purple-400" />
                                          <span>{attTime}</span>
                                        </div>
                                        <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-zinc-600 shrink-0" />
                                      </>
                                    )}

                                    <div className="inline-flex items-center gap-1 font-bold shrink-0">
                                      <Bookmark className="w-3 h-3 text-[#0b57d0] dark:text-[#a8c7fa]" />
                                      <span className="text-[#1f1f1f] dark:text-[#e3e3e3] font-semibold text-[9.5px] web-attempt-score-label">Score:</span>
                                      <span className="font-extrabold font-mono text-[#0b57d0] dark:text-[#a8c7fa] web-attempt-score-value">{attCorrect}/{attTotalQs}</span>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1.5 ml-auto shrink-0">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedReportAttempt(att);
                                      }}
                                      className="inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 py-1 min-h-[26px] rounded-full bg-[#d3e3fd] hover:bg-[#c2e7ff] dark:bg-[#004a77] dark:hover:bg-[#005a92] active:scale-95 text-[#041e49] dark:text-[#c2e7ff] text-[10px] font-bold border-0 transition-all cursor-pointer shrink-0 touch-manipulation"
                                      title="View detailed test report & analysis"
                                      aria-label="Analysis"
                                    >
                                      <BarChart2 className="w-3 h-3 stroke-[2.2] shrink-0 pointer-events-none" />
                                      <span className="hidden sm:inline pointer-events-none">Analysis</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (onViewAttemptResult) onViewAttemptResult(att);
                                      }}
                                      className="inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 py-1 min-h-[26px] rounded-full bg-[#0b57d0] hover:bg-[#0842a0] active:scale-95 text-white text-[10px] font-bold border-0 transition-all cursor-pointer shrink-0 touch-manipulation"
                                      title="View detailed test solutions"
                                      aria-label="Solutions"
                                    >
                                      <Eye className="w-3 h-3 stroke-[2.2] shrink-0 pointer-events-none" />
                                      <span className="hidden sm:inline pointer-events-none">Solutions</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
            {hasMoreHistoryGroups && (
              <div ref={historySentinelRef} className="col-span-full h-8 w-full" aria-hidden="true" />
            )}

            {hasMoreAttempts && onLoadMoreAttempts && (
              <div className="pt-2 text-center">
                <button
                  id="load-more-attempts-btn"
                  onClick={() => onLoadMoreAttempts()}
                  disabled={isLoadingMoreAttempts}
                  className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-[28px] bg-[#f0f4f9] hover:bg-[#e6ecf5] dark:bg-[#1e2024] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold transition-all shadow-none active:scale-95 cursor-pointer disabled:opacity-60 border-0"
                >
                  {isLoadingMoreAttempts ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0b57d0] dark:text-[#a8c7fa]" />
                      <span>Loading older attempts...</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                      <span>Load older attempts</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
    {reportAnalysisOverlay}
    </>
  );
};

export const AnalyticsDashboard = PerformanceAnalytics;
