import React, { useState, useMemo, useRef, useEffect } from 'react';
import { setAppThemeColor } from '../lib/appThemeColor';
import { secureStorage } from '../lib/secureStorage';
import {
  ArrowLeft,
  Award,
  Target,
  CheckCircle2,
  XCircle,
  MinusCircle,
  Clock,
  Zap,
  BarChart2,
  Eye,
  RotateCcw,
  Layers,
  Sparkles,
  Compass,
  TrendingUp,
  TrendingDown,
  BookOpen,
  Bot,
  Send,
  Lightbulb,
  X,
  Wand2,
  ChevronDown,
  ChevronUp,
  BrainCircuit,
  Check,
  FileText,
  Maximize2,
  Minimize2,
  Trophy,
  AlertCircle,
  ChevronLeft,
  Loader2
} from 'lucide-react';
import type { TestAttempt, MathTest, MathQuestion, TestLeaderboardSummary } from '../types';
import { getQuestionExplanation } from '../types';
import { isAttemptOmrMode, loadScopedAttempts, loadFullTestOnDemand } from '../lib/storage';
import { fetchTestLeaderboard } from '../lib/firebase';
import { TestLeaderboardModal } from './TestLeaderboardModal';
import { APP_STYLES } from './ui/AppStyles';
import { useBackHandler } from '../hooks/useBackNavigation';
import { MathRenderer } from './MathRenderer';
import { interpolateQuestionWithFixedVars } from '../lib/dynamicMathEngine/localMathEngine';
import { QuestionDiagramViewer } from './QuestionDiagramViewer';
import { initFocusLossProtector, enableContentSecurityDeterrence } from '../lms/security';
import { useApp } from '../lms/LmsContext';
import { isMasterUser } from '../lib/masterAccount';

export interface TestReportAnalysisViewProps {
  attempt: TestAttempt;
  test?: MathTest | null;
  allTests?: MathTest[];
  isFirstAttempt?: boolean;
  onClose: () => void;
  onRetakeTest?: (testId: string) => void;
  onViewRawSolutions?: (attempt: TestAttempt) => void;
  onGenerateThetaCourse?: (prompt: string) => void;
  onNavigateTab?: (tab: string) => void;
}

export interface SubtopicAnalysisItem {
  subtopic: string;
  parentTopic: string;
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  accuracy: number;
  precision: number;
  attemptedCount: number;
  allQuestions: number[];
  questions: Array<{
    questionNumber: number;
    questionId: string;
    isCorrect: boolean;
    isAttempted: boolean;
    subtopic?: string;
  }>;
  category?: 'strong' | 'moderate' | 'weak' | 'unattempted';
  statusBadge?: string;
  statusType?: 'success' | 'warning' | 'danger' | 'info';
  isStrong?: boolean;
  recommendation?: string;
}

export interface TopicAnalysisItem {
  topic: string;
  parentTopic?: string;
  totalQuestions: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  accuracy: number;
  precision: number;
  attemptedCount: number;
  allQuestions: number[];
  correctQuestions: number[];
  wrongQuestions: number[];
  skippedQuestions: number[];
  subtopics: string[];
  subtopicItems: SubtopicAnalysisItem[];
  questions: Array<{
    questionNumber: number;
    questionId: string;
    isCorrect: boolean;
    isAttempted: boolean;
    subtopic?: string;
  }>;
}

interface QuestionClassification {
  primaryName: string;
  parentTopic?: string;
  subtopic?: string;
}

/**
 * Question topic & subtopic classifier:
 * 1. Checks `topic` / `qtopic` for primary topic
 * 2. Checks `subtopic` for granular concept classification
 * 3. Falls back to defaultTopic
 */
function extractQuestionClassification(q: any, defaultTopic: string): QuestionClassification {
  if (!q) {
    return { primaryName: defaultTopic || 'General Mathematics' };
  }

  if (typeof q === 'string') {
    try {
      const parsed = JSON.parse(q);
      if (parsed && typeof parsed === 'object') {
        return extractQuestionClassification(parsed, defaultTopic);
      }
    } catch {}
  }

  const rawSubtopic = (q.subtopic && typeof q.subtopic === 'string' && q.subtopic.trim() ? q.subtopic.trim() : undefined) ||
                      (q.subTopic && typeof q.subTopic === 'string' && q.subTopic.trim() ? q.subTopic.trim() : undefined) ||
                      (q.sub_topic && typeof q.sub_topic === 'string' && q.sub_topic.trim() ? q.sub_topic.trim() : undefined) ||
                      (q.concept && typeof q.concept === 'string' && q.concept.trim() ? q.concept.trim() : undefined) ||
                      (q.conceptTopic && typeof q.conceptTopic === 'string' && q.conceptTopic.trim() ? q.conceptTopic.trim() : undefined) ||
                      (q.question?.subtopic && typeof q.question.subtopic === 'string' && q.question.subtopic.trim() ? q.question.subtopic.trim() : undefined) ||
                      (q.q?.subtopic && typeof q.q?.subtopic === 'string' && q.q.subtopic.trim() ? q.q.subtopic.trim() : undefined);
  const rawQtopic = q.qtopic || q.qTopic || q.QTopic || q.Qtopic || q.q_topic || q.questionTopic;
  const cleanQtopic = typeof rawQtopic === 'string' && rawQtopic.trim() ? rawQtopic.trim() : undefined;
  const cleanTopic = typeof q.topic === 'string' && q.topic.trim() ? q.topic.trim() : undefined;

  let embeddedSubtopic: string | undefined = undefined;
  let embeddedTopic: string | undefined = undefined;
  if (typeof q.text === 'string') {
    if (q.text.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(q.text);
        if (parsed?.subtopic && typeof parsed.subtopic === 'string' && parsed.subtopic.trim()) {
          embeddedSubtopic = parsed.subtopic.trim();
        }
        if (parsed?.topic && typeof parsed.topic === 'string' && parsed.topic.trim()) {
          embeddedTopic = parsed.topic.trim();
        }
      } catch {}
    }
  }

  const subtopic = rawSubtopic || embeddedSubtopic;
  const topic = cleanTopic || cleanQtopic || embeddedTopic || defaultTopic || 'General Mathematics';

  return {
    primaryName: topic,
    parentTopic: topic,
    subtopic: subtopic,
  };
}

function formatQuestionList(nums: number[]): string {
  if (!nums || nums.length === 0) return '';
  return nums.map((n) => `Q${n}`).join(', ');
}

/**
 * Computes the correct option letter ('A', 'B', 'C', 'D'...) and
 * user's selected option letter for option highlighting matching OMR evaluation table.
 */
function computeQuestionLetters(
  q: MathQuestion | null,
  qDetail?: { selectedOption?: string; isCorrect?: boolean; isAttempted?: boolean } | null
): { correctOpt: string; userOpt: string } {
  let correctOpt = 'A';
  if (q?.correctAnswer !== undefined && q.correctAnswer !== null) {
    const corrStr = String(q.correctAnswer).trim();
    const foundCorrIdx = (q.options || []).findIndex((o) => String(o).trim() === corrStr);
    if (foundCorrIdx >= 0) {
      correctOpt = String.fromCharCode(65 + foundCorrIdx);
    } else if (corrStr.length === 1 && corrStr.toUpperCase() >= 'A' && corrStr.toUpperCase() <= 'Z') {
      correctOpt = corrStr.toUpperCase();
    } else if (!isNaN(Number(corrStr)) && Number(corrStr) >= 0 && Number(corrStr) < (q.options?.length || 4)) {
      correctOpt = String.fromCharCode(65 + Number(corrStr));
    }
  } else if (q?.correctOptionIndex !== undefined && q.correctOptionIndex !== null && !isNaN(Number(q.correctOptionIndex))) {
    correctOpt = String.fromCharCode(65 + Number(q.correctOptionIndex));
  }

  let userOpt = '';
  if (qDetail?.selectedOption) {
    const optText = String(qDetail.selectedOption).trim();
    if (optText.startsWith('Option ')) {
      userOpt = optText.replace('Option ', '').trim().toUpperCase();
    } else {
      const foundIdx = (q?.options || []).findIndex((o) => String(o).trim() === optText);
      if (foundIdx >= 0) {
        userOpt = String.fromCharCode(65 + foundIdx);
      } else if (optText.length === 1 && optText.toUpperCase() >= 'A' && optText.toUpperCase() <= 'Z') {
        userOpt = optText.toUpperCase();
      }
    }
  }

  return { correctOpt, userOpt };
}

export interface PresetAddon {
  id: string;
  label: string;
  queryText: string;
  icon: React.ComponentType<{ className?: string }>;
  isThetaSpecial?: boolean;
}

const PRESET_ADDONS: PresetAddon[] = [
  {
    id: 'theta_full_masterclass',
    label: 'Theta 6-Module Masterclass',
    queryText: 'Generate full Theta AI 6-module diagnostic remedial masterclass with step-by-step derivations and practice drills',
    icon: Bot,
    isThetaSpecial: true,
  },
  {
    id: 'theta_concept_recovery',
    label: 'Theta Concept Recovery',
    queryText: 'Theta in-depth concept recovery breaking down why these error traps occur and common misconceptions',
    icon: BrainCircuit,
    isThetaSpecial: true,
  },
  {
    id: 'theta_formula_drills',
    label: 'Theta High-Yield Drills',
    queryText: 'Theta formula cheat-sheet with rapid 30-second elimination drills and memory anchors',
    icon: Sparkles,
    isThetaSpecial: true,
  },
  {
    id: 'shortcuts_traps',
    label: 'Shortcut Tricks & Traps',
    queryText: 'Focus heavily on shortcut tricks, speed heuristics, and counterexample traps',
    icon: Zap,
  },
  {
    id: 'derivations',
    label: 'Theoretical Derivations',
    queryText: 'Deep step-by-step theoretical derivations and mathematical proofs',
    icon: BookOpen,
  },
  {
    id: 'practice_questions',
    label: '5 Practice Questions',
    queryText: 'Provide 5 challenging exam-level practice questions with complete solutions',
    icon: Target,
  },
  {
    id: 'formula_sheet',
    label: 'Formula Cheat-Sheet',
    queryText: 'Comprehensive high-yield formula cheat-sheet and identity summary table',
    icon: FileText,
  },
  {
    id: 'visual_analogies',
    label: 'Visual & Geometric Analogies',
    queryText: 'Intuitive geometric, physical, and visual analogies for abstract concepts',
    icon: Lightbulb,
  },
  {
    id: 'elimination_heuristics',
    label: '30s Elimination Checks',
    queryText: '30-second option elimination heuristics and quick sanity checks',
    icon: Clock,
  },
];

export const TestReportAnalysisView: React.FC<TestReportAnalysisViewProps> = ({
  attempt,
  test,
  allTests = [],
  isFirstAttempt,
  onClose,
  onRetakeTest,
  onViewRawSolutions,
  onGenerateThetaCourse,
  onNavigateTab,
}) => {
  const [isLaunchingSolutions, setIsLaunchingSolutions] = useState(false);

  // Pre-warm TestResultView chunk while user reads the Analysis page
  useEffect(() => {
    void import('./TestResultView');
  }, []);

  let isThetaAiEnabled = true;
  try {
    const appCtx = useApp();
    const isMaster = isMasterUser(appCtx.user);
    isThetaAiEnabled = isMaster || Boolean(appCtx.studentFeatureAccess?.enableThetaAiChatbot);
  } catch {
    // Graceful fallback if rendered outside LmsProvider
  }

  const effectiveIsFirst = useMemo(() => {
    if (typeof isFirstAttempt === 'boolean') {
      return isFirstAttempt;
    }
    try {
      const stored = loadScopedAttempts();
      const testAtts = stored.filter(a => 
        (attempt.testId && a.testId === attempt.testId) ||
        (attempt.testTitle && a.testTitle && a.testTitle.toLowerCase() === attempt.testTitle.toLowerCase())
      );
      if (testAtts.length > 1) {
        testAtts.sort((a, b) => {
          return new Date(a.completedAt || a.createdAt || 0).getTime() - new Date(b.completedAt || b.createdAt || 0).getTime();
        });
        return testAtts[0]?.id === attempt.id;
      }
    } catch {}
    return true;
  }, [isFirstAttempt, attempt.id, attempt.testId, attempt.testTitle]);
  const [expandedPerformanceTopics, setExpandedPerformanceTopics] = useState<Record<string, boolean>>({});
  const [expandedActionableTopics, setExpandedActionableTopics] = useState<Record<string, boolean>>({});
  const [performanceFilter, setPerformanceFilter] = useState<'all' | 'strong' | 'actionable' | 'practice' | 'unattempted'>('all');
  const [multiChapterViewMode, setMultiChapterViewMode] = useState<'chapters' | 'concepts'>('chapters');
  const [fullScreenChapterId, setFullScreenChapterId] = useState<string | null>(null);
  const [fullScreenSubtopicFilter, setFullScreenSubtopicFilter] = useState<'all' | 'strong' | 'practice' | 'unattempted'>('all');
  const [selectedSubtopicQuestionsModal, setSelectedSubtopicQuestionsModal] = useState<{
    subtopic: string;
    chapter: string;
    subtopicItem: SubtopicAnalysisItem;
    initialQuestionNumber?: number;
  } | null>(null);

  const isRemedial = Boolean(
    (test as any)?.isPersonalizedRemedial ||
    test?.category === 'Remedial' ||
    (test?.id && String(test.id).startsWith('remedial_')) ||
    (attempt?.testId && String(attempt.testId).startsWith('remedial_')) ||
    attempt?.testTopic === 'Personalized Test' ||
    attempt?.testTopic === 'Targeted Remedial Practice' ||
    (test as any)?.remedialAssignment
  );

  const [leaderboardSummary, setLeaderboardSummary] = useState<TestLeaderboardSummary | null>(null);
  const [isLeaderboardOpen, setIsLeaderboardOpen] = useState<boolean>(false);
  const [asyncHydratedTest, setAsyncHydratedTest] = useState<MathTest | null>(null);

  useEffect(() => {
    if (test && Array.isArray(test.questions) && test.questions.length > 0) return;
    const testId = test?.id || attempt?.testId;
    if (!testId) return;

    let isMounted = true;
    loadFullTestOnDemand(testId, allTests, null, (test as any)?.batchId || (attempt as any)?.batchId)
      .then((full) => {
        if (!isMounted) return;
        if (full && Array.isArray(full.questions) && full.questions.length > 0) {
          setAsyncHydratedTest(full);
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
    };
  }, [test, attempt, allTests]);

  const resolvedLbPaperRev = attempt?.paperRevision || test?.paperRevision;
  const resolvedLbBatchId = (attempt as any)?.batchId || (test as any)?.batchId || null;

  useEffect(() => {
    if (!isRemedial && (attempt?.testId || attempt?.testTitle)) {
      fetchTestLeaderboard(attempt.testId || '', attempt.testTitle, true, resolvedLbPaperRev, resolvedLbBatchId)
        .then(setLeaderboardSummary)
        .catch(() => {});
    }
  }, [attempt?.testId, attempt?.testTitle, resolvedLbPaperRev, resolvedLbBatchId, isRemedial]);
  const [extraAddonsPrompt, setExtraAddonsPrompt] = useState<string>('');
  const promptBarInputRef = useRef<HTMLInputElement>(null);
  const [isWindowObscured, setIsWindowObscured] = useState<boolean>(false);

  useEffect(() => {
    const cleanupFocus = initFocusLossProtector((obscured) => {
      setIsWindowObscured(obscured);
    });
    const cleanupDeterrence = enableContentSecurityDeterrence();
    return () => {
      cleanupFocus();
      cleanupDeterrence();
    };
  }, []);

  const handleOpenSubtopicQuestions = (sub: SubtopicAnalysisItem, initialQNum?: number) => {
    setSelectedSubtopicQuestionsModal({
      subtopic: sub.subtopic,
      chapter: sub.parentTopic,
      subtopicItem: sub,
      initialQuestionNumber: initialQNum,
    });
  };

  // Auto-scroll to specific question when clicked from a chip
  useEffect(() => {
    if (selectedSubtopicQuestionsModal?.initialQuestionNumber) {
      const timer = setTimeout(() => {
        const el = document.getElementById(`subtopic-q-${selectedSubtopicQuestionsModal.initialQuestionNumber}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [selectedSubtopicQuestionsModal]);

  // Device gesture, hardware back & keyboard handler for subtopic questions full view (highest priority)
  useBackHandler({
    isOpen: !!selectedSubtopicQuestionsModal,
    onBack: () => setSelectedSubtopicQuestionsModal(null),
    priority: 75,
    id: 'subtopic_questions_full_view',
  });

  // Device gesture, hardware back & keyboard handler for full-page chapter view
  useBackHandler({
    isOpen: !!fullScreenChapterId && !selectedSubtopicQuestionsModal,
    onBack: () => setFullScreenChapterId(null),
    priority: 70,
    id: 'fullscreen_chapter_subtopics_view',
  });

  // Device gesture, hardware back & keyboard handler for TestReportAnalysisView itself
  useBackHandler({
    isOpen: !fullScreenChapterId && !selectedSubtopicQuestionsModal,
    onBack: onClose,
    priority: 65,
    id: 'test_report_analysis_view',
  });

  // Notify parent App shell to hide app navbar & bottom nav while analysis report is active
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('report-analysis-view-active', { detail: { isOpen: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent('report-analysis-view-active', { detail: { isOpen: false } }));
    };
  }, []);

  // Synchronize global app layout: suppress universal navbar when report analysis is open
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('reportAnalysisToggle', { detail: { isOpen: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent('reportAnalysisToggle', { detail: { isOpen: false } }));
    };
  }, []);

  // Synchronize status bar theme-color for web app / mobile PWA to match page body in both light and dark modes
  useEffect(() => {
    const isDark = document.documentElement.classList.contains('dark');
    const targetColor = isDark ? '#0b0c10' : '#ffffff';
    setAppThemeColor(targetColor);
  }, [fullScreenChapterId, selectedSubtopicQuestionsModal]);

  // Synchronize mobile fullscreen state for Chapter Full Screen and Subtopic Questions modal
  useEffect(() => {
    const isChapterOrSubtopicsActive = Boolean(fullScreenChapterId || selectedSubtopicQuestionsModal);
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('elevate-chapter-fullscreen-active', isChapterOrSubtopicsActive);
      document.documentElement.classList.toggle('elevate-chapter-fullscreen-active', isChapterOrSubtopicsActive);
      window.dispatchEvent(
        new CustomEvent('elevate:chapter-fullscreen-active', {
          detail: { active: isChapterOrSubtopicsActive },
        })
      );
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.body.classList.remove('elevate-chapter-fullscreen-active');
        document.documentElement.classList.remove('elevate-chapter-fullscreen-active');
        window.dispatchEvent(
          new CustomEvent('elevate:chapter-fullscreen-active', {
            detail: { active: false },
          })
        );
      }
    };
  }, [fullScreenChapterId, selectedSubtopicQuestionsModal]);

  // Guarantee clean scroll reset on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
  }, []);

  const togglePerformanceTopic = (topicName: string) => {
    setExpandedPerformanceTopics((prev) => {
      const currentExpanded = prev[topicName] !== undefined
        ? !!prev[topicName]
        : (isSingleChapter || filteredPerformanceItems.length === 1);
      return {
        ...prev,
        [topicName]: !currentExpanded,
      };
    });
  };

  const toggleActionableTopic = (id: string) => {
    setExpandedActionableTopics((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const toggleAllActionableTopics = () => {
    const allExpanded = actionableTopicGroups.length > 0 && actionableTopicGroups.every((g) => !!expandedActionableTopics[g.id]);
    const nextState: Record<string, boolean> = {};
    actionableTopicGroups.forEach((g) => {
      nextState[g.id] = !allExpanded;
    });
    setExpandedActionableTopics(nextState);
  };

  // Find associated test from props, embedded attempt data, or local storage
  const resolvedTest = useMemo(() => {
    if (asyncHydratedTest && Array.isArray(asyncHydratedTest.questions) && asyncHydratedTest.questions.length > 0) {
      return asyncHydratedTest;
    }
    if (test && Array.isArray(test.questions) && test.questions.length > 0) return test;

    // 1. Check allTests prop by ID or Title
    const foundInProps = allTests.find(
      (t) => (t && t.id && t.id === attempt.testId) || (t && t.title && t.title === attempt.testTitle)
    );
    if (foundInProps && Array.isArray(foundInProps.questions) && foundInProps.questions.length > 0) {
      return foundInProps;
    }

    // 2. Check embedded question arrays in attempt
    if ((attempt as any)?.test && Array.isArray((attempt as any).test.questions) && (attempt as any).test.questions.length > 0) {
      return (attempt as any).test;
    }
    if (Array.isArray((attempt as any)?.questions) && (attempt as any).questions.length > 0) {
      return {
        id: attempt.testId,
        title: attempt.testTitle,
        topic: attempt.testTopic,
        questions: (attempt as any).questions,
      } as MathTest;
    }

    // 3. Search Encrypted Vault across all scoped keys
    try {
      const scopedKeys = secureStorage.keys('math_tests_scoped_');
      for (const k of scopedKeys) {
        try {
          const raw = secureStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const match = parsed.find(
                (t: any) => (t && t.id === attempt.testId) || (t && t.title && t.title === attempt.testTitle)
              );
              if (match && Array.isArray(match.questions) && match.questions.length > 0) {
                return match;
              }
            }
          }
        } catch {}
      }

      const extraKeys = ['math_tests_custom', 'custom_tests', 'math_practice_tests', 'saved_tests'];
      for (const k of extraKeys) {
        try {
          const raw = secureStorage.getItem(k);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const match = parsed.find(
                (t: any) => (t && t.id === attempt.testId) || (t && t.title && t.title === attempt.testTitle)
              );
              if (match && Array.isArray(match.questions) && match.questions.length > 0) {
                return match;
              }
            }
          }
        } catch {}
      }
    } catch {}

    return test || foundInProps || null;
  }, [test, allTests, attempt, asyncHydratedTest]);

  const isOmr = isAttemptOmrMode(attempt);

  // Normalize questions & answers
  const answersMap = attempt.answers || {};
  const testQuestions: MathQuestion[] = resolvedTest?.questions || [];

  // Determine total questions
  const totalQuestions = Math.max(
    testQuestions.length,
    Object.keys(answersMap).length,
    attempt.totalPoints || 10
  );

  // Detailed question analysis list
  const questionDetails = useMemo(() => {
    const list = [];
    const baseTopic = resolvedTest?.topic || attempt.testTopic || 'General Mathematics';

    for (let i = 0; i < totalQuestions; i++) {
      const qNum = i + 1;
      const q = testQuestions[i] || null;
      const qId = q?.id || `q_${qNum}`;
      const ans = answersMap[qId] || answersMap[String(qNum)] || answersMap[String(i)] || null;

      const isAttempted = Boolean(ans && ans.selectedOption !== undefined && ans.selectedOption !== null && String(ans.selectedOption).trim() !== '');
      const isCorrect = Boolean(ans && ans.isCorrect);
      const isWrong = isAttempted && !isCorrect;
      const isSkipped = !isAttempted;

      // Question-specific topic & subtopic classification
      let cls = extractQuestionClassification(q, '');
      if ((!cls.primaryName || cls.primaryName === '' || !cls.subtopic) && ans) {
        const ansCls = extractQuestionClassification(ans, '');
        if (!cls.primaryName || cls.primaryName === '') cls.primaryName = ansCls.primaryName;
        if (!cls.subtopic) cls.subtopic = ansCls.subtopic;
      }
      if (!cls.primaryName || cls.primaryName === '') {
        cls = { primaryName: baseTopic, parentTopic: baseTopic, subtopic: cls.subtopic };
      }

      list.push({
        questionNumber: qNum,
        questionId: qId,
        question: q,
        answer: ans,
        isAttempted,
        isCorrect,
        isWrong,
        isSkipped,
        topic: cls.primaryName,
        parentTopic: cls.parentTopic,
        subtopic: cls.subtopic,
        timeSpentSeconds: ans?.timeSpentSeconds || 0,
        selectedOption: ans?.selectedOption || '',
      });
    }
    return list;
  }, [totalQuestions, testQuestions, answersMap, resolvedTest, attempt]);

  // Aggregate metrics
  const correctCount = questionDetails.filter((q) => q.isCorrect).length;
  const attemptedCount = questionDetails.filter((q) => q.isAttempted).length;
  const wrongCount = Math.max(0, attemptedCount - correctCount);
  const skippedCount = Math.max(0, totalQuestions - attemptedCount);

  // Score & Metrics
  const score = attempt.score ?? correctCount;
  const totalPoints = attempt.totalPoints || totalQuestions;
  const scorePercentage = Math.round((score / Math.max(1, totalPoints)) * 100);
  const accuracy = attemptedCount > 0 ? Math.round((correctCount / attemptedCount) * 100) : 0;
  const precision = Math.round((correctCount / Math.max(1, totalQuestions)) * 100);
  const attemptRate = Math.round((attemptedCount / Math.max(1, totalQuestions)) * 100);

  // Negative marking impact
  const penaltyPoints = Number((wrongCount * 0.25).toFixed(2));
  const netEstimatedScore = Math.max(0, Number((score - penaltyPoints).toFixed(2)));

  // Time & Speed
  const totalTimeSpent = attempt.timeSpentSeconds || 0;
  const avgSecondsPerQuestion = attemptedCount > 0 ? Math.round(totalTimeSpent / attemptedCount) : 0;

  const pacingEvaluation = useMemo(() => {
    if (avgSecondsPerQuestion === 0) return { label: 'Standard Pace', color: 'text-blue-500' };
    if (avgSecondsPerQuestion < 35) return { label: 'Lightning Fast', color: 'text-amber-500' };
    if (avgSecondsPerQuestion <= 90) return { label: 'Optimal Speed', color: 'text-emerald-500' };
    return { label: 'Deliberate', color: 'text-purple-500' };
  }, [avgSecondsPerQuestion]);

  // Group by Question-Specific Topics (and nested Subtopics)
  const topicBreakdown = useMemo(() => {
    const topicMap: Record<string, {
      topic: string;
      parentTopic?: string;
      totalQuestions: number;
      correctCount: number;
      wrongCount: number;
      skippedCount: number;
      attemptedCount: number;
      allQuestions: number[];
      correctQuestions: number[];
      wrongQuestions: number[];
      skippedQuestions: number[];
      subtopicsMap: Record<string, {
        subtopic: string;
        parentTopic: string;
        totalQuestions: number;
        correctCount: number;
        wrongCount: number;
        skippedCount: number;
        attemptedCount: number;
        allQuestions: number[];
        questions: Array<{
          questionNumber: number;
          questionId: string;
          isCorrect: boolean;
          isAttempted: boolean;
          subtopic?: string;
        }>;
      }>;
      questions: Array<{
        questionNumber: number;
        questionId: string;
        isCorrect: boolean;
        isAttempted: boolean;
        subtopic?: string;
      }>;
    }> = {};

    questionDetails.forEach((q) => {
      const top = q.topic || 'General Mathematics';
      const sub = q.subtopic?.trim() || `${top} - Core Concept`;

      if (!topicMap[top]) {
        topicMap[top] = {
          topic: top,
          parentTopic: q.parentTopic,
          totalQuestions: 0,
          correctCount: 0,
          wrongCount: 0,
          skippedCount: 0,
          attemptedCount: 0,
          allQuestions: [],
          correctQuestions: [],
          wrongQuestions: [],
          skippedQuestions: [],
          subtopicsMap: {},
          questions: [],
        };
      }

      const tObj = topicMap[top];
      tObj.totalQuestions++;
      tObj.allQuestions.push(q.questionNumber);
      if (q.isAttempted) tObj.attemptedCount++;

      if (q.isCorrect) {
        tObj.correctCount++;
        tObj.correctQuestions.push(q.questionNumber);
      } else if (q.isWrong) {
        tObj.wrongCount++;
        tObj.wrongQuestions.push(q.questionNumber);
      } else if (q.isSkipped) {
        tObj.skippedCount++;
        tObj.skippedQuestions.push(q.questionNumber);
      }

      const qItem = {
        questionNumber: q.questionNumber,
        questionId: q.questionId,
        isCorrect: q.isCorrect,
        isAttempted: q.isAttempted,
        subtopic: q.subtopic,
      };

      tObj.questions.push(qItem);

      // Track subtopic under parent topic
      if (sub) {
        if (!tObj.subtopicsMap[sub]) {
          tObj.subtopicsMap[sub] = {
            subtopic: sub,
            parentTopic: top,
            totalQuestions: 0,
            correctCount: 0,
            wrongCount: 0,
            skippedCount: 0,
            attemptedCount: 0,
            allQuestions: [],
            questions: [],
          };
        }
        const sObj = tObj.subtopicsMap[sub];
        sObj.totalQuestions++;
        sObj.allQuestions.push(q.questionNumber);
        if (q.isAttempted) sObj.attemptedCount++;
        if (q.isCorrect) sObj.correctCount++;
        else if (q.isWrong) sObj.wrongCount++;
        else if (q.isSkipped) sObj.skippedCount++;
        sObj.questions.push(qItem);
      }
    });

    return Object.values(topicMap).map((t): TopicAnalysisItem => {
      const subtopicItems: SubtopicAnalysisItem[] = Object.values(t.subtopicsMap).map((s) => ({
        ...s,
        accuracy: s.attemptedCount > 0 ? Math.round((s.correctCount / s.attemptedCount) * 100) : 0,
        precision: s.totalQuestions > 0 ? Math.round((s.correctCount / s.totalQuestions) * 100) : 0,
      }));

      return {
        topic: t.topic,
        parentTopic: t.parentTopic,
        totalQuestions: t.totalQuestions,
        correctCount: t.correctCount,
        wrongCount: t.wrongCount,
        skippedCount: t.skippedCount,
        attemptedCount: t.attemptedCount,
        allQuestions: t.allQuestions,
        correctQuestions: t.correctQuestions,
        wrongQuestions: t.wrongQuestions,
        skippedQuestions: t.skippedQuestions,
        subtopics: Object.keys(t.subtopicsMap),
        subtopicItems,
        questions: t.questions,
        accuracy: t.attemptedCount > 0 ? Math.round((t.correctCount / t.attemptedCount) * 100) : 0,
        precision: t.totalQuestions > 0 ? Math.round((t.correctCount / t.totalQuestions) * 100) : 0,
      };
    });
  }, [questionDetails]);

  // Strong Topics (Validated: Attempted > 0, Accuracy >= 75%, Correct > Wrong, and adequate coverage)
  const strongTopics = useMemo(() => {
    return topicBreakdown.filter((t) => {
      const coverageRate = t.totalQuestions > 0 ? t.attemptedCount / t.totalQuestions : 0;
      return t.attemptedCount > 0 && t.accuracy >= 75 && t.correctCount > t.wrongCount && (coverageRate >= 0.5 || t.totalQuestions <= 2);
    });
  }, [topicBreakdown]);

  // Weaker Topics (Actionable: Attempted with Accuracy < 60% OR Wrong >= Correct)
  const weakTopics = useMemo(() => {
    return topicBreakdown.filter((t) => {
      return t.attemptedCount > 0 && (t.accuracy < 60 || t.wrongCount >= t.correctCount);
    });
  }, [topicBreakdown]);

  // Actionable Improvements organized Topic-Wise (Consistent 4-Tier Logic)
  const actionableTopicGroups = useMemo(() => {
    const list: Array<{
      id: string;
      topic: string;
      title: string;
      totalQuestions: number;
      correctCount: number;
      wrongCount: number;
      skippedCount: number;
      accuracy: number;
      statusBadge: string;
      statusType: 'danger' | 'warning' | 'info' | 'success';
      description: string;
      recommendation: string;
      subtopicItems: SubtopicAnalysisItem[];
    }> = [];

    topicBreakdown.forEach((t) => {
      const hasAttempted = t.attemptedCount > 0;
      const coverageRate = t.totalQuestions > 0 ? t.attemptedCount / t.totalQuestions : 0;
      const isStrong = hasAttempted && t.accuracy >= 75 && t.correctCount > t.wrongCount && (coverageRate >= 0.5 || t.totalQuestions <= 2);

      if (!hasAttempted) {
        list.push({
          id: `topic-unattempted-${t.topic}`,
          topic: t.topic,
          title: `${t.topic} (Unattempted)`,
          totalQuestions: t.totalQuestions,
          correctCount: 0,
          wrongCount: 0,
          skippedCount: t.totalQuestions,
          accuracy: 0,
          statusBadge: 'Unattempted',
          statusType: 'info',
          description: `All ${t.totalQuestions} question(s) in ${t.topic} were skipped without an attempt.`,
          recommendation: `Expand your question coverage in ${t.topic} by practicing faster formula identification so you can attempt these questions.`,
          subtopicItems: t.subtopicItems,
        });
      } else if (!isStrong) {
        const isCritical = t.accuracy < 50 || t.wrongCount >= t.correctCount;
        let recommendation = `Review standard definitions, theorem hypotheses, and key counterexamples in ${t.topic}.`;
        if (t.accuracy < 50) {
          recommendation = `Priority revision required: Rebuild foundational concepts in ${t.topic} (${t.correctCount} correct, ${t.wrongCount} wrong). Work through step-by-step example derivations before re-attempting.`;
        } else if (t.accuracy < 70) {
          recommendation = `Strengthen problem recognition in ${t.topic}: Solve targeted practice problems to eliminate algebraic and boundary-case slips.`;
        } else if (coverageRate < 0.5) {
          recommendation = `High accuracy on solved questions, but ${t.skippedCount} question(s) were skipped in ${t.topic}. Expand your practice coverage to attempt all questions with speed.`;
        } else if (t.wrongCount > 0) {
          recommendation = `Examine the solution notes for the ${t.wrongCount} missed question(s) in ${t.topic} to understand subtle counterexamples or formula constraints.`;
        }

        const filteredSubtopics = t.subtopicItems.filter(
          (s) => s.wrongCount > 0 || (s.attemptedCount > 0 && s.accuracy < 70) || (s.attemptedCount === 0 && s.totalQuestions > 0)
        );
        const subtopicItems = filteredSubtopics.length > 0 ? filteredSubtopics : t.subtopicItems;

        list.push({
          id: `topic-${t.topic}`,
          topic: t.topic,
          title: t.topic,
          totalQuestions: t.totalQuestions,
          correctCount: t.correctCount,
          wrongCount: t.wrongCount,
          skippedCount: t.skippedCount,
          accuracy: t.accuracy,
          statusBadge: isCritical ? 'High Priority' : coverageRate < 0.5 ? 'Partial Coverage' : 'Needs Practice',
          statusType: isCritical ? 'danger' : 'warning',
          description: `Under ${t.topic} (${t.totalQuestions} questions total), ${t.correctCount} answered correctly, ${t.wrongCount} answered incorrectly, and ${t.skippedCount} left unattempted.`,
          recommendation,
          subtopicItems,
        });
      }
    });

    return list;
  }, [topicBreakdown]);

  // Helper to evaluate subtopic performance consistently
  const evaluateSubtopic = (sub: SubtopicAnalysisItem) => {
    const hasAttempted = sub.attemptedCount > 0;
    let category: 'strong' | 'moderate' | 'weak' | 'unattempted';
    let statusBadge: string;
    let statusType: 'success' | 'warning' | 'danger' | 'info';
    let recommendation: string;

    if (!hasAttempted) {
      category = 'unattempted';
      statusBadge = 'Unattempted';
      statusType = 'info';
      recommendation = `Left unattempted (${sub.skippedCount} skipped). Review foundational formulas to attempt with speed.`;
    } else if (sub.accuracy >= 75 && sub.wrongCount === 0) {
      category = 'strong';
      statusBadge = `${sub.accuracy}% (Strong)`;
      statusType = 'success';
      recommendation = `Mastered with 100% precision. Maintain periodic revision to preserve speed.`;
    } else if (sub.accuracy >= 60 && sub.correctCount >= sub.wrongCount) {
      category = 'moderate';
      statusBadge = `${sub.accuracy}% (Developing)`;
      statusType = 'warning';
      recommendation = `Good foundation, but ${sub.wrongCount} slips occurred. Practice 5-10 varied problems to eliminate mistakes.`;
    } else {
      category = 'weak';
      statusBadge = `${sub.accuracy}% (Needs Practice)`;
      statusType = 'danger';
      recommendation = `Priority focus required: Review core theorems, formula constraints, and standard counterexamples.`;
    }

    return {
      category,
      statusBadge,
      statusType,
      isStrong: category === 'strong',
      recommendation,
    };
  };

  // Adaptive Granularity Detection: Single-Chapter vs Multi-Chapter Test
  const isSingleChapter = topicBreakdown.length <= 1;

  // Unified Performance & Actionable Items (Professional 4-Tier Categorization with Subtopic Diagnostics)
  const unifiedPerformanceItems = useMemo(() => {
    return topicBreakdown.map((t) => {
      const hasAttempted = t.attemptedCount > 0;
      const netScore = Math.max(0, Number((t.correctCount - 0.25 * t.wrongCount).toFixed(2)));
      const coverageRate = t.totalQuestions > 0 ? t.attemptedCount / t.totalQuestions : 0;
      const precisionRate = t.totalQuestions > 0 ? Math.round((t.correctCount / t.totalQuestions) * 100) : 0;

      // Evaluate each subtopic
      const evaluatedSubtopics = (t.subtopicItems || []).map((sub) => {
        const evalResult = evaluateSubtopic(sub);
        return {
          ...sub,
          ...evalResult,
        };
      });

      const strongSubtopicsCount = evaluatedSubtopics.filter((s) => s.category === 'strong').length;
      const practiceSubtopicsCount = evaluatedSubtopics.filter((s) => s.category === 'weak' || s.category === 'moderate').length;
      const unattemptedSubtopicsCount = evaluatedSubtopics.filter((s) => s.category === 'unattempted').length;

      let category: 'strong' | 'moderate' | 'weak' | 'unattempted';
      let statusBadge: string;
      let statusType: 'success' | 'warning' | 'danger' | 'info';
      let recommendation: string;

      if (!hasAttempted) {
        // Tier 1: 0 questions attempted -> Unattempted (Never marked as Strong or 0% Weaker!)
        category = 'unattempted';
        statusBadge = 'Unattempted';
        statusType = 'info';
        recommendation = `You skipped all ${t.totalQuestions} question(s) in ${t.topic}. Practice timed solving to build confidence and attempt these questions next time.`;
      } else if (
        t.accuracy >= 75 &&
        t.correctCount > t.wrongCount &&
        (coverageRate >= 0.5 || t.totalQuestions <= 2)
      ) {
        // Tier 2: Strong / Mastered (High accuracy >= 75%, more correct than wrong, at least 50% attempted)
        category = 'strong';
        const isMastered = t.wrongCount === 0 && t.skippedCount === 0;
        statusBadge = isMastered ? 'Mastered' : 'Strong';
        statusType = 'success';
        recommendation = `Excellent mastery in ${t.topic}! Solved ${t.correctCount}/${t.totalQuestions} with ${t.accuracy}% accuracy. Continue practicing challenging problem variations to maintain speed.`;
      } else if (
        (t.accuracy >= 60 && t.correctCount > t.wrongCount) ||
        (t.accuracy >= 75 && coverageRate < 0.5)
      ) {
        // Tier 3: Moderate / Developing (60-74% accuracy OR high accuracy on < 50% coverage)
        category = 'moderate';
        statusBadge = coverageRate < 0.5 ? 'Partial Coverage' : 'Developing';
        statusType = 'warning';
        if (coverageRate < 0.5) {
          recommendation = `High accuracy on attempted questions, but ${t.skippedCount} question(s) were skipped in ${t.topic}. Expand your practice coverage so you can solve all questions with confidence.`;
        } else {
          recommendation = `Solid foundation in ${t.topic} with ${t.accuracy}% accuracy, but ${t.wrongCount} question(s) were incorrect. Practice targeted problems to eliminate careless slips.`;
        }
      } else {
        // Tier 4: Weaker / Needs Practice (Accuracy < 60% OR Wrong >= Correct)
        category = 'weak';
        const isCritical = t.accuracy < 40 || (t.wrongCount >= t.correctCount && t.wrongCount > 1);
        statusBadge = isCritical ? 'High Priority' : 'Needs Practice';
        statusType = isCritical ? 'danger' : 'warning';
        if (isCritical) {
          recommendation = `Priority revision required: Rebuild foundational concepts and formulas in ${t.topic} (${t.correctCount} correct, ${t.wrongCount} incorrect). Review step-by-step solutions before re-testing.`;
        } else {
          recommendation = `Needs practice in ${t.topic}: Review the solution notes for the ${t.wrongCount} missed question(s) to understand formula constraints and standard counterexamples.`;
        }
      }

      const isStrong = category === 'strong';

      return {
        id: `unified-${t.topic}`,
        topic: t.topic,
        title: t.topic,
        totalQuestions: t.totalQuestions,
        correctCount: t.correctCount,
        wrongCount: t.wrongCount,
        skippedCount: t.skippedCount,
        attemptedCount: t.attemptedCount,
        accuracy: t.accuracy,
        precision: precisionRate,
        netScore,
        category,
        isStrong,
        statusBadge,
        statusType,
        recommendation,
        subtopicItems: evaluatedSubtopics,
        strongSubtopicsCount,
        practiceSubtopicsCount,
        unattemptedSubtopicsCount,
        questions: t.questions,
      };
    });
  }, [topicBreakdown]);

  // All evaluated subtopics aggregated across all chapters (for All Concepts Radar)
  const allEvaluatedSubtopics = useMemo(() => {
    const list: Array<SubtopicAnalysisItem & {
      category: 'strong' | 'moderate' | 'weak' | 'unattempted';
      statusBadge: string;
      statusType: 'success' | 'warning' | 'danger' | 'info';
      isStrong: boolean;
      recommendation: string;
      parentTopic: string;
    }> = [];

    unifiedPerformanceItems.forEach((t) => {
      (t.subtopicItems || []).forEach((sub) => {
        list.push({
          ...sub,
          parentTopic: t.topic,
          category: sub.category || 'weak',
          statusBadge: sub.statusBadge || 'Needs Practice',
          statusType: sub.statusType || 'danger',
          isStrong: !!sub.isStrong,
          recommendation: sub.recommendation || '',
        });
      });
    });

    return list;
  }, [unifiedPerformanceItems]);

  // Counts for Subtopics & Concepts
  const subtopicCounts = useMemo(() => {
    const strong = allEvaluatedSubtopics.filter((s) => s.category === 'strong').length;
    const practice = allEvaluatedSubtopics.filter((s) => s.category === 'weak' || s.category === 'moderate').length;
    const unattempted = allEvaluatedSubtopics.filter((s) => s.category === 'unattempted').length;
    return {
      all: allEvaluatedSubtopics.length,
      strong,
      practice,
      unattempted,
      actionable: practice + unattempted,
    };
  }, [allEvaluatedSubtopics]);

  // Counts for Chapters
  const chapterCounts = useMemo(() => {
    const strong = unifiedPerformanceItems.filter((i) => i.isStrong).length;
    const actionable = unifiedPerformanceItems.filter((i) => !i.isStrong).length;
    return {
      all: unifiedPerformanceItems.length,
      strong,
      actionable,
    };
  }, [unifiedPerformanceItems]);

  const strongCount = chapterCounts.strong;
  const actionableCount = chapterCounts.actionable;

  // Filtered Performance Items (Chapters or Concepts based on isSingleChapter & multiChapterViewMode)
  const filteredPerformanceItems = useMemo(() => {
    if (isSingleChapter) {
      // In Single Chapter mode, we display the chapter card, but its subtopics are filtered by performanceFilter
      return unifiedPerformanceItems;
    }

    if (performanceFilter === 'strong') {
      return unifiedPerformanceItems.filter((item) => item.isStrong || item.strongSubtopicsCount > 0);
    }
    if (performanceFilter === 'actionable' || performanceFilter === 'practice') {
      return unifiedPerformanceItems.filter((item) => !item.isStrong);
    }
    return unifiedPerformanceItems;
  }, [unifiedPerformanceItems, performanceFilter, isSingleChapter]);

  // Filtered All Concepts Radar items
  const filteredRadarConcepts = useMemo(() => {
    if (performanceFilter === 'strong') {
      return allEvaluatedSubtopics.filter((s) => s.category === 'strong');
    }
    if (performanceFilter === 'practice' || performanceFilter === 'actionable') {
      return allEvaluatedSubtopics.filter((s) => s.category === 'weak' || s.category === 'moderate');
    }
    if (performanceFilter === 'unattempted') {
      return allEvaluatedSubtopics.filter((s) => s.category === 'unattempted');
    }
    return allEvaluatedSubtopics;
  }, [allEvaluatedSubtopics, performanceFilter]);

  // Full-Screen Chapter View Data
  const fullScreenChapter = useMemo(() => {
    if (!fullScreenChapterId) return null;
    return unifiedPerformanceItems.find((c) => c.id === fullScreenChapterId) || null;
  }, [fullScreenChapterId, unifiedPerformanceItems]);

  const fullScreenDisplayedSubtopics = useMemo(() => {
    if (!fullScreenChapter) return [];
    const subs = fullScreenChapter.subtopicItems || [];
    if (fullScreenSubtopicFilter === 'strong') {
      return subs.filter((s: any) => s.category === 'strong');
    }
    if (fullScreenSubtopicFilter === 'practice') {
      return subs.filter((s: any) => s.category === 'weak' || s.category === 'moderate');
    }
    if (fullScreenSubtopicFilter === 'unattempted') {
      return subs.filter((s: any) => s.category === 'unattempted');
    }
    return subs;
  }, [fullScreenChapter, fullScreenSubtopicFilter]);

  // Toggle or append a preset add-on to extraAddonsPrompt
  const handleTogglePresetAddon = (addon: PresetAddon) => {
    const cleanLabel = addon.label.trim();
    const cleanQuery = addon.queryText.trim();
    const isPresent = extraAddonsPrompt.toLowerCase().includes(cleanLabel.toLowerCase()) || 
                      extraAddonsPrompt.toLowerCase().includes(cleanQuery.toLowerCase());
    
    if (isPresent) {
      // Remove it
      const escapedLabel = cleanLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escapedQuery = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`[,\\s]*(${escapedLabel}|${escapedQuery})[,\\s]*`, 'gi');
      const updated = extraAddonsPrompt.replace(regex, ', ').replace(/^,\s*|,\s*$/g, '').trim();
      setExtraAddonsPrompt(updated);
    } else {
      // Append it
      const updated = extraAddonsPrompt.trim()
        ? `${extraAddonsPrompt.trim()}, ${cleanLabel}`
        : cleanLabel;
      setExtraAddonsPrompt(updated);
    }
    if (promptBarInputRef.current) {
      promptBarInputRef.current.focus();
    }
  };

  // Trigger Theta AI Course Material Generator in a new conversation
  const handleGenerateThetaMaterial = () => {
    const weakItems = topicBreakdown.filter(
      (t) => t.wrongCount > 0 || (t.attemptedCount > 0 && t.accuracy < 70) || t.skippedCount > 0
    );

    let promptText = `# 📚 Master Remedial Crash Course & Actionable Study Guide: "${attempt.testTitle || 'Mathematics Assessment'}"\n\n`;
    promptText += `Please generate an in-depth, structured revision masterclass based on my diagnostic performance on **"${attempt.testTitle || 'Mathematics Assessment'}"**.\n`;
    promptText += `**Diagnostic Score:** ${score}/${totalPoints} points (${accuracy}% Accuracy) • **Total Questions:** ${totalQuestions} (${correctCount} Correct, ${wrongCount} Wrong, ${skippedCount} Skipped)\n\n`;
    
    promptText += `## 🎯 Target Topics & Actionable Improvement Focus Areas:\n`;

    if (weakItems.length > 0) {
      weakItems.forEach((t, idx) => {
        promptText += `\n### ${idx + 1}. Chapter / Topic: **${t.topic}**\n`;
        promptText += `- **Performance:** ${t.correctCount}/${t.totalQuestions} Correct (${t.accuracy}% Accuracy), ${t.wrongCount} Incorrect, ${t.skippedCount} Skipped\n`;
        
        const subtopicsWithIssues = t.subtopicItems.filter(
          (s) => s.wrongCount > 0 || (s.attemptedCount > 0 && s.accuracy < 70) || s.skippedCount > 0
        );
        if (subtopicsWithIssues.length > 0) {
          promptText += `- **Target Subtopic Focus Areas & Missed Concepts:**\n`;
          subtopicsWithIssues.forEach((s) => {
            promptText += `  • **${s.subtopic}**: Question(s) ${formatQuestionList(s.allQuestions)} (Accuracy: ${s.accuracy}%, ${s.wrongCount} Wrong, ${s.skippedCount} Skipped)\n`;
          });
        } else if (t.subtopics.length > 0) {
          promptText += `- **Covered Subtopics:** ${t.subtopics.join(', ')}\n`;
        }
      });
    } else {
      promptText += `All primary topics achieved high accuracy. Covered topics: ${topicBreakdown.map((t) => t.topic).join(', ')}.\n`;
    }

    if (extraAddonsPrompt && extraAddonsPrompt.trim()) {
      promptText += `\n## 💡 Custom User Directives & Extra Add-ons (High Priority):\n`;
      promptText += `> **User Request:** "${extraAddonsPrompt.trim()}"\n\n`;
      promptText += `*(Note: Please explicitly customize the explanations, depth of proofs, problem difficulty, and special focus topics to fulfill this custom directive above.)*\n`;
    }

    promptText += `\n## 📐 Structural Modules Required (Produce a Full Masterclass):\n`;
    promptText += `Please generate a comprehensive, pedagogical course using clean Markdown headings, bullet points, and LaTeX mathematical typesetting ($...$ for inline formulas, $$...$$ for standalone display equations) structured across these 6 modules:\n\n`;
    
    promptText += `### Module 1: Diagnostic Deconstruction & Error Traps\n`;
    promptText += `- Why students commonly stumble in the target subtopics above.\n`;
    promptText += `- Detail subtle counterexamples, sign flips, non-invertible edge cases, domain restrictions, and boundary conditions.\n\n`;

    promptText += `### Module 2: Rigorous Theoretical Foundations & Geometric Intuition\n`;
    promptText += `- Formal mathematical definitions, statements of key theorems, and concise proof sketches.\n`;
    promptText += `- Intuitive geometric or physical analogies to ground abstract algebraic/calculus concepts.\n\n`;

    promptText += `### Module 3: High-Yield Formula Sheet & Speed Shortcuts\n`;
    promptText += `- Summary table/list of core properties, identities, matrix properties, and transformation rules.\n`;
    promptText += `- Rapid elimination shortcuts, special value substitutions, and 30-second sanity checks for competitive tests.\n\n`;

    promptText += `### Module 4: Step-by-Step Worked Exemplar Derivations\n`;
    promptText += `- 2 to 3 detailed, worked-out master problems specifically targeting the weak subtopics.\n`;
    promptText += `- Provide full step-by-step LaTeX derivations with clear commentary on each transformation step.\n\n`;

    promptText += `### Module 5: Targeted Retention Practice Set (with Step-by-Step Solutions)\n`;
    promptText += `- 3 to 5 graded practice questions ranging from conceptual to advanced exam difficulty.\n`;
    promptText += `- Provide complete mathematical derivations and explanations for each problem.\n\n`;

    promptText += `### Module 6: 3-Day Actionable Retention & Mastery Plan\n`;
    promptText += `- Day 1: Concept Reconstruction & Proof Review\n`;
    promptText += `- Day 2: Timed Formula Recall & Speed Drills\n`;
    promptText += `- Day 3: Full Re-assessment & Error Elimination\n`;

    if (onGenerateThetaCourse) {
      onGenerateThetaCourse(promptText);
    } else if (onNavigateTab) {
      try {
        secureStorage.setItem('theta_initial_prompt_pending', promptText);
      } catch {}
      onNavigateTab('chatbot');
    }
  };

  // Format date helper
  const formattedDate = useMemo(() => {
    const raw = attempt.completedAt || attempt.createdAt;
    if (!raw) return 'Recently';
    try {
      const d = new Date(raw);
      return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return 'Recently';
    }
  }, [attempt]);

  return (
    <div
      data-no-pull-refresh="true"
      className={`m3-tab-active fixed inset-0 z-50 ${APP_STYLES.page} overflow-y-auto overscroll-y-contain flex flex-col font-sans select-text [scrollbar-width:thin]`}
    >
      {/* Anti-Screenshot & Screen Blackout Veil */}
      {isWindowObscured && (
        <div
          onClick={() => setIsWindowObscured(false)}
          className="fixed inset-0 z-[999999] bg-black flex flex-col items-center justify-center p-6 text-center text-white select-none cursor-pointer"
        >
          <div className="w-16 h-16 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center mb-3 ring-4 ring-amber-500/10">
            <AlertCircle className="w-8 h-8" />
          </div>
          <h3 className="text-base sm:text-lg font-bold text-white mb-1">
            Protected Solutions Window
          </h3>
          <p className="text-xs text-slate-300 max-w-sm mb-4 leading-relaxed">
            Screen capture, multi-finger gesture, or window focus change detected. Tap anywhere to resume viewing solutions.
          </p>
          <div className="flex items-center space-x-2 text-[10px] font-mono text-amber-400/90 bg-amber-950/60 px-3.5 py-1.5 rounded-full border border-amber-500/30">
            <span>Solutions Protection Active</span>
            <span>•</span>
            <span>Anti-Capture Protected</span>
          </div>
        </div>
      )}
      {/* Transparent Clean Sticky Header Banner (Fixed, No border line, plain surface) */}
      <header className="sticky top-0 z-30 bg-white dark:bg-[#0b0c10] shadow-none border-none border-0 shrink-0 transition-colors">
        <div className="max-w-[1750px] w-full mx-auto px-3 sm:px-6 lg:px-8 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.6rem)] pb-2.5 sm:pb-3">
          <div className="flex items-center justify-between gap-3 px-0.5 py-1">
            {/* Left: Back Arrow ("back array") & Test Title */}
            <div className="flex items-center gap-2 min-w-0">
              <button
                id="report-back-btn"
                type="button"
                onClick={onClose}
                className="p-1.5 -ml-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-800 dark:text-zinc-100 border-none bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95 shrink-0"
                title="Back to History"
                aria-label="Back"
              >
                <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white truncate tracking-tight">
                    {attempt.testTitle || 'Test Report & Analysis'}
                  </h1>
                  {isOmr ? (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-bold bg-[#ffe8d9] dark:bg-[#432313] text-[#ea580c] dark:text-[#ff9d5c] shrink-0 border-0 outline-none">
                      OMR
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-[11px] font-bold bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] shrink-0 border-0 outline-none">
                      Online
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate flex items-center gap-1.5 mt-0.5">
                  <span>{attempt.testTopic || 'Mathematics'}</span>
                  <span>•</span>
                  <span>{formattedDate}</span>
                </p>
              </div>
            </div>

            {/* Right: Actions (View Solutions, Leaderboard without close button) */}
            <div className="flex items-center gap-2">
              {!isRemedial && (
                <button
                  id="report-top-leaderboard-btn"
                  type="button"
                  onClick={() => setIsLeaderboardOpen(true)}
                  className="w-9 h-9 sm:w-auto sm:h-9 sm:px-3.5 rounded-full bg-[#f0f4f9] dark:bg-[#1e2024] hover:bg-[#e6ecf5] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] font-bold text-xs border-0 ring-0 shadow-none flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-[transform,opacity,background-color,color] outline-none"
                  title="View Test Leaderboard & Rankings"
                >
                  <Trophy className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-orange-500 dark:text-orange-400 stroke-[2.2]" />
                  <span className="hidden sm:inline">Leaderboard</span>
                </button>
              )}
              {onViewRawSolutions && (
                <button
                  id="report-top-view-solutions-btn"
                  type="button"
                  disabled={isLaunchingSolutions}
                  onClick={async () => {
                    if (isLaunchingSolutions) return;
                    setIsLaunchingSolutions(true);
                    try {
                      const attWithTest = (resolvedTest && Array.isArray(resolvedTest.questions) && resolvedTest.questions.length > 0)
                        ? { ...attempt, test: resolvedTest }
                        : attempt;
                      await onViewRawSolutions(attWithTest);
                    } finally {
                      setIsLaunchingSolutions(false);
                    }
                  }}
                  className="w-9 h-9 sm:w-auto sm:h-9 sm:px-4 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] text-white font-bold text-xs shadow-xs border-0 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-[transform,opacity,background-color,color] outline-none disabled:opacity-75"
                  title="View full step-by-step solutions"
                >
                  {isLaunchingSolutions ? (
                    <>
                      <Loader2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin shrink-0" />
                      <span className="hidden sm:inline">Opening...</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-4 h-4 sm:w-3.5 sm:h-3.5 stroke-[2.2]" />
                      <span className="hidden sm:inline">View Solutions</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Report Body Container: Optimized with bottom padding for mobile bottom nav header */}
      <main className="flex-1 max-w-[1750px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-1 pb-[calc(7.5rem+env(safe-area-inset-bottom,0px))] md:pb-12 space-y-4">
        {/* ==================================================================== */}
        {/* 1. SCORECARD & PRIMARY KPI HERO SECTION                              */}
        {/* ==================================================================== */}
        <div className="bg-transparent border-0 border-b border-slate-100 dark:border-zinc-800/70 shadow-none px-1 py-2 pb-6 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap pb-3 border-b border-slate-100 dark:border-[#2c3040]">
            <h2 className="text-[15px] sm:text-lg font-bold text-slate-900 dark:text-zinc-100 tracking-tight whitespace-nowrap">
              Test Performance Overview
            </h2>

            {/* Global Rank Tag strictly at the top-right corner without border ring or hash - Strictly for 1st ever attempt on standard tests */}
            {!isRemedial && effectiveIsFirst && leaderboardSummary?.currentUserRank ? (
              <button
                type="button"
                onClick={() => setIsLeaderboardOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-black bg-orange-500/15 text-orange-700 dark:text-orange-300 hover:bg-orange-500/25 active:scale-95 transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 shadow-none shrink-0"
                title={`Leaderboard Rank ${leaderboardSummary.currentUserRank}${leaderboardSummary.totalParticipants > 0 ? ` of ${leaderboardSummary.totalParticipants}` : ''} - Click to view leaderboard`}
              >
                <Trophy className="w-3.5 h-3.5 text-orange-500 dark:text-orange-400 stroke-[2.2]" />
                <span>Rank {leaderboardSummary.currentUserRank}</span>
              </button>
            ) : null}
          </div>

          {/* KPI Grid - Center-Aligned Minimal Tonal Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3.5">
            {/* KPI 1: Score & Points */}
            <div className="rounded-[20px] bg-[#f6f8fc] dark:bg-[#16181d] px-3 py-3 border-0 ring-1 ring-black/[0.03] dark:ring-white/[0.05] shadow-none flex flex-col items-center justify-center text-center">
              <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-zinc-400 mb-1">
                <Award className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                <span className="text-xs font-bold">Total Score</span>
              </div>
              <div>
                <div className="text-lg sm:text-xl font-extrabold text-[#0b57d0] dark:text-[#a8c7fa]">
                  {score} <span className="text-xs font-semibold text-slate-400 dark:text-zinc-500">/ {totalPoints}</span>
                </div>
                <p className="text-[10.5px] font-bold text-slate-500 dark:text-zinc-400 mt-0.5">
                  {scorePercentage}% Score
                </p>
              </div>
            </div>

            {/* KPI 2: Accuracy */}
            <div className="rounded-[20px] bg-[#f6f8fc] dark:bg-[#16181d] px-3 py-3 border-0 ring-1 ring-black/[0.03] dark:ring-white/[0.05] shadow-none flex flex-col items-center justify-center text-center">
              <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-zinc-400 mb-1">
                <Target className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                <span className="text-xs font-bold">Accuracy</span>
              </div>
              <div>
                <div className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-zinc-100">
                  {accuracy}%
                </div>
                <p className="text-[10.5px] font-bold text-slate-500 dark:text-zinc-400 mt-0.5">
                  {correctCount} of {attemptedCount} attempted
                </p>
              </div>
            </div>

            {/* KPI 3: Precision / Efficiency */}
            <div className="rounded-[20px] bg-[#f6f8fc] dark:bg-[#16181d] px-3 py-3 border-0 ring-1 ring-black/[0.03] dark:ring-white/[0.05] shadow-none flex flex-col items-center justify-center text-center">
              <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-zinc-400 mb-1">
                <Compass className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                <span className="text-xs font-bold">Precision</span>
              </div>
              <div>
                <div className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-zinc-100">
                  {precision}%
                </div>
                <p className="text-[10.5px] font-bold text-slate-500 dark:text-zinc-400 mt-0.5">
                  Net: ~{netEstimatedScore} pts
                </p>
              </div>
            </div>

            {/* KPI 4: Time Spent & Pacing */}
            <div className="rounded-[20px] bg-[#f6f8fc] dark:bg-[#16181d] px-3 py-3 border-0 ring-1 ring-black/[0.03] dark:ring-white/[0.05] shadow-none flex flex-col items-center justify-center text-center">
              <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-zinc-400 mb-1">
                <Clock className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                <span className="text-xs font-bold">Avg. Speed</span>
              </div>
              <div>
                <div className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-zinc-100">
                  {avgSecondsPerQuestion > 0 ? `${avgSecondsPerQuestion}s` : 'N/A'}
                </div>
                <p className={`text-[10.5px] font-bold ${pacingEvaluation.color} mt-0.5`}>
                  {pacingEvaluation.label}
                </p>
              </div>
            </div>
          </div>

          {/* Response Distribution Strip with Thin Border Ring */}
          <div className="bg-transparent px-1 py-3 pb-4 border-0 border-b border-slate-100 dark:border-zinc-800/70 shadow-none space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-900 dark:text-zinc-100">
              <span className="flex items-center gap-1.5">
                <BarChart2 className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                Response Distribution ({totalQuestions} Total Questions)
              </span>
              <span className="text-slate-500 dark:text-zinc-400 text-[11px]">Attempt Rate: {attemptRate}%</span>
            </div>

            {/* Multi-segment Bar */}
            <div className="h-2.5 w-full bg-slate-200/70 dark:bg-[#252830] rounded-full overflow-hidden flex">
              <div
                style={{ width: `${(correctCount / totalQuestions) * 100}%` }}
                className="bg-[#0b57d0] dark:bg-[#a8c7fa] h-full"
                title={`Correct: ${correctCount}`}
              />
              <div
                style={{ width: `${(wrongCount / totalQuestions) * 100}%` }}
                className="bg-rose-500 h-full"
                title={`Wrong: ${wrongCount}`}
              />
              <div
                style={{ width: `${(skippedCount / totalQuestions) * 100}%` }}
                className="bg-slate-300 dark:bg-zinc-600 h-full"
                title={`Skipped: ${skippedCount}`}
              />
            </div>

            {/* Count Pills (Single row on mobile) */}
            <div className="flex items-center gap-1.5 sm:gap-2 pt-0.5 text-[11px] sm:text-xs flex-nowrap overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
              <div className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full bg-[#0b57d0]/10 text-[#0b57d0] dark:text-[#a8c7fa] font-bold border-0 ring-0 whitespace-nowrap shrink-0">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>{correctCount} Correct</span>
              </div>
              <div className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 font-bold border-0 ring-0 whitespace-nowrap shrink-0">
                <XCircle className="w-3 h-3 shrink-0" />
                <span>{wrongCount} Incorrect</span>
              </div>
              <div className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full bg-slate-500/10 text-slate-700 dark:text-zinc-300 font-bold border-0 ring-0 whitespace-nowrap shrink-0">
                <MinusCircle className="w-3 h-3 shrink-0" />
                <span>{skippedCount} Skipped</span>
              </div>
            </div>
          </div>
        </div>

        {/* ==================================================================== */}
        {/* 2. TOPIC-WISE PERFORMANCE & ACTIONABLE INSIGHTS (ADAPTIVE SECTION)   */}
        {/* ==================================================================== */}
        <div className="bg-transparent border-0 shadow-none px-1 py-2 pb-4 space-y-4">
          {/* Section Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-1">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-[#d3e3fd]/60 dark:bg-[#004a77]/40 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center font-bold shrink-0 border-0 ring-0">
                <Compass className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-[15px] sm:text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight whitespace-nowrap">
                    {isSingleChapter ? 'Topic-Wise Performance' : 'Chapter-Wise Performance'}
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-[#0b57d0]/10 text-[#0b57d0] dark:text-[#a8c7fa] whitespace-nowrap shrink-0">
                    {isSingleChapter ? 'Single-Chapter Diagnostic' : 'Multi-Chapter Mock'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                  {isSingleChapter
                    ? 'Granular subtopic concept classification with cognitive diagnosis & targeted AI recommendations'
                    : 'Complete chapter & subtopic concept classification with cross-chapter diagnostic radar'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {/* Multi-Chapter View Mode Switcher: By Chapters vs All Concepts Radar */}
              {!isSingleChapter && (
                <div className="flex items-center bg-slate-100/80 dark:bg-[#141619] p-1 rounded-full gap-0.5 sm:gap-1 border border-slate-300 dark:border-zinc-700 shadow-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setMultiChapterViewMode('chapters');
                      setPerformanceFilter('all');
                    }}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap flex items-center gap-1.5 shrink-0 active:scale-95 ${
                      multiChapterViewMode === 'chapters'
                        ? 'bg-white dark:bg-[#282a30] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    <span>By Chapters</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMultiChapterViewMode('concepts');
                      setPerformanceFilter('all');
                    }}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap flex items-center gap-1.5 shrink-0 active:scale-95 ${
                      multiChapterViewMode === 'concepts'
                        ? 'bg-white dark:bg-[#282a30] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <Compass className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    <span>All Concepts Radar</span>
                  </button>
                </div>
              )}

              {/* Filter Tabs: Adaptive for Single-Chapter vs Multi-Chapter */}
              {isSingleChapter || multiChapterViewMode === 'concepts' ? (
                <div className="flex items-center bg-slate-100/80 dark:bg-[#141619] p-1 rounded-full gap-0.5 sm:gap-1 border border-slate-300 dark:border-zinc-700 shadow-xs max-w-full overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden shrink-0 flex-nowrap">
                  <button
                    type="button"
                    onClick={() => setPerformanceFilter('all')}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      performanceFilter === 'all'
                        ? 'bg-white dark:bg-[#282a30] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    All ({subtopicCounts.all})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerformanceFilter('strong')}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      performanceFilter === 'strong'
                        ? 'bg-emerald-500 text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Strong ({subtopicCounts.strong})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerformanceFilter('practice')}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      performanceFilter === 'practice'
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Needs Practice ({subtopicCounts.practice})
                  </button>
                  {subtopicCounts.unattempted > 0 && (
                    <button
                      type="button"
                      onClick={() => setPerformanceFilter('unattempted')}
                      className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                        performanceFilter === 'unattempted'
                          ? 'bg-slate-600 dark:bg-zinc-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      Unattempted ({subtopicCounts.unattempted})
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center bg-slate-100/80 dark:bg-[#141619] p-1 rounded-full gap-0.5 sm:gap-1 border border-slate-300 dark:border-zinc-700 shadow-xs max-w-full overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden shrink-0 flex-nowrap">
                  <button
                    type="button"
                    onClick={() => setPerformanceFilter('all')}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      performanceFilter === 'all'
                        ? 'bg-white dark:bg-[#282a30] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    All Chapters ({chapterCounts.all})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerformanceFilter('strong')}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      performanceFilter === 'strong'
                        ? 'bg-emerald-500 text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Strong ({chapterCounts.strong})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerformanceFilter('actionable')}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      performanceFilter === 'actionable'
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Actionable Focus ({chapterCounts.actionable})
                  </button>
                </div>
              )}

              {/* Toggle All Chapters (only in chapters view) */}
              {(isSingleChapter || multiChapterViewMode === 'chapters') && (
                <button
                  type="button"
                  onClick={() => {
                    const allKeys = filteredPerformanceItems.map((item) => item.id);
                    const allCurrentlyExpanded = allKeys.length > 0 && allKeys.every((k) =>
                      expandedPerformanceTopics[k] !== undefined
                        ? !!expandedPerformanceTopics[k]
                        : (isSingleChapter || filteredPerformanceItems.length === 1)
                    );
                    const nextState: Record<string, boolean> = { ...expandedPerformanceTopics };
                    allKeys.forEach((k) => {
                      nextState[k] = !allCurrentlyExpanded;
                    });
                    setExpandedPerformanceTopics(nextState);
                  }}
                  className="px-3.5 py-1.5 rounded-full text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-700 dark:text-zinc-200 dark:bg-[#282a30] dark:hover:bg-[#34374a] border border-slate-300 dark:border-zinc-700 transition-colors cursor-pointer ring-0 shadow-xs active:scale-95 shrink-0 whitespace-nowrap"
                >
                  Toggle All
                </button>
              )}
            </div>
          </div>

          {/* VIEW 1: ALL CONCEPTS RADAR (When in Multi-Chapter mode and radar selected) */}
          {!isSingleChapter && multiChapterViewMode === 'concepts' ? (
            <div className="grid gap-2.5 sm:gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRadarConcepts.length > 0 ? (
                filteredRadarConcepts.map((sub, sIdx) => {
                  return (
                    <div
                      key={sIdx}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleOpenSubtopicQuestions(sub)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenSubtopicQuestions(sub);
                        }
                      }}
                      className="m3-tap-card virtual-card-render bg-[#f6f8fc] dark:bg-[#16181d] hover:bg-[#edf2fa] dark:hover:bg-[#1d2026] rounded-[22px] border-0 ring-1 ring-black/[0.04] dark:ring-white/[0.06] shadow-none overflow-hidden px-3 py-3 space-y-2 text-xs text-[#1f1f1f] dark:text-[#e3e3e3] flex flex-col justify-between cursor-pointer select-none"
                      title={`Click to view questions & step-by-step solutions for ${sub.subtopic}`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-1.5">
                          <div>
                            <span className="font-bold text-slate-900 dark:text-zinc-100 text-xs block leading-snug">
                              {sub.subtopic}
                            </span>
                            <span className="inline-block mt-0.5 px-2 py-0.5 rounded-md text-[9px] font-bold bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400">
                              {sub.parentTopic}
                            </span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9.5px] font-extrabold shrink-0 border-0 ring-0 ${
                              sub.category === 'strong'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : sub.category === 'moderate'
                                ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                : sub.category === 'unattempted'
                                ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {sub.statusBadge}
                          </span>
                        </div>

                        {/* Question Chips */}
                        <div className="flex flex-wrap items-center gap-1 pt-1">
                          {sub.questions.map((q) => {
                            let chipStyle = 'bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300';
                            let iconNode = <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-zinc-500 shrink-0 inline-block" />;
                            if (q.isCorrect) {
                              chipStyle = 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] font-bold';
                              iconNode = <Check className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                            } else if (q.isAttempted) {
                              chipStyle = 'bg-rose-100 text-rose-600 dark:bg-rose-950/80 dark:text-rose-400 font-bold';
                              iconNode = <X className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                            }

                            return (
                              <button
                                key={q.questionNumber}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenSubtopicQuestions(sub, q.questionNumber);
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] border-0 ring-0 cursor-pointer ${chipStyle}`}
                                title={`View Q${q.questionNumber} Question & Solution`}
                              >
                                <span className="w-3 h-3 rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                                  {iconNode}
                                </span>
                                <span>Q{q.questionNumber}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-1.5 flex items-center justify-between text-[10px] text-slate-500 dark:text-zinc-400">
                        <span>{sub.correctCount}/{sub.totalQuestions} Correct</span>
                        <span className="flex items-center gap-1 group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] font-medium transition-colors">
                          <span>{sub.wrongCount} Wrong • {sub.skippedCount} Skipped</span>
                        </span>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="col-span-full p-8 text-center text-xs text-slate-500 dark:text-zinc-400 bg-transparent border-0 shadow-none">
                  No concepts match the selected filter.
                </div>
              )}
            </div>
          ) : (
            /* VIEW 2: CHAPTER-WISE ADAPTIVE ACCORDION CARDS */
            <div
              className={`grid gap-3 lg:gap-4 items-start ${
                filteredPerformanceItems.length === 1
                  ? 'grid-cols-1'
                  : 'grid-cols-1 md:grid-cols-2'
              }`}
            >
              {filteredPerformanceItems.length > 0 ? (
                filteredPerformanceItems.map((item) => {
                  // In single-chapter mode or single item, default to expanded!
                  const isExpanded = expandedPerformanceTopics[item.id] !== undefined
                    ? !!expandedPerformanceTopics[item.id]
                    : (isSingleChapter || filteredPerformanceItems.length === 1);
                  const subItems = item.subtopicItems || [];

                  // Filter subtopics based on performanceFilter
                  let displayedSubItems = subItems;
                  if (isSingleChapter) {
                    if (performanceFilter === 'strong') {
                      displayedSubItems = subItems.filter((s: any) => s.category === 'strong');
                    } else if (performanceFilter === 'practice') {
                      displayedSubItems = subItems.filter((s: any) => s.category === 'weak' || s.category === 'moderate');
                    } else if (performanceFilter === 'unattempted') {
                      displayedSubItems = subItems.filter((s: any) => s.category === 'unattempted');
                    }
                  } else {
                    if (performanceFilter === 'strong') {
                      displayedSubItems = subItems.filter((s: any) => s.category === 'strong');
                    } else if (performanceFilter === 'actionable' || performanceFilter === 'practice') {
                      displayedSubItems = subItems.filter((s: any) => s.category !== 'strong');
                    }
                  }

                  return (
                    <div
                      key={item.id}
                      className="rounded-[24px] bg-[#f6f8fc] dark:bg-[#16181d] border-0 ring-1 ring-black/[0.04] dark:ring-white/[0.06] shadow-none overflow-hidden flex flex-col h-fit self-start transition-[transform,opacity,background-color,color]"
                    >
                      <div>
                        {/* Main Clickable Topic Row */}
                        <div
                          onClick={() => togglePerformanceTopic(item.id)}
                          className="rounded-[24px] p-3.5 sm:p-4 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/5 active:bg-slate-100/80 dark:active:bg-white/[0.08] transition-colors select-none"
                        >
                          <div className="min-w-0 flex-1">
                            {/* Row 1: Chapter Name & Subtopics Count */}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 truncate" title={item.topic}>
                                {item.topic}
                              </h4>
                              {subItems.length > 0 && (
                                <span className="text-[10px] font-semibold text-slate-500 dark:text-zinc-400 shrink-0">
                                  ({subItems.length} {subItems.length === 1 ? 'subtopic' : 'subtopics'})
                                </span>
                              )}
                            </div>

                            {/* Row 2: Strong & Practice Strip */}
                            <div className="inline-flex items-center gap-2 sm:gap-2.5 px-2.5 py-0.5 mt-1.5 rounded-full bg-[#f0f4f9] dark:bg-[#282a30] text-[10.5px] font-semibold shrink-0">
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0 inline-block" />
                                <strong className="font-extrabold text-emerald-800 dark:text-emerald-200">{item.strongSubtopicsCount}</strong> Strong
                              </span>

                              <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                              <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0 inline-block" />
                                <strong className="font-extrabold text-rose-800 dark:text-rose-200">{item.practiceSubtopicsCount}</strong> Practice
                              </span>
                            </div>

                            {/* Metric Concept Progress Bar */}
                            <div className="w-full h-1.5 bg-slate-200/80 dark:bg-zinc-800 rounded-full overflow-hidden flex mt-2 max-w-md">
                              {item.strongSubtopicsCount > 0 && (
                                <div
                                  style={{ width: `${(item.strongSubtopicsCount / (subItems.length || 1)) * 100}%` }}
                                  className="bg-emerald-500 h-full"
                                  title={`${item.strongSubtopicsCount} Strong Concepts`}
                                />
                              )}
                              {item.practiceSubtopicsCount > 0 && (
                                <div
                                  style={{ width: `${(item.practiceSubtopicsCount / (subItems.length || 1)) * 100}%` }}
                                  className="bg-rose-500 h-full"
                                  title={`${item.practiceSubtopicsCount} Needs Practice`}
                                />
                              )}
                              {item.unattemptedSubtopicsCount > 0 && (
                                <div
                                  style={{ width: `${(item.unattemptedSubtopicsCount / (subItems.length || 1)) * 100}%` }}
                                  className="bg-slate-300 dark:bg-zinc-600 h-full"
                                  title={`${item.unattemptedSubtopicsCount} Unattempted`}
                                />
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border-0 ring-0 ${
                                item.category === 'strong'
                                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                  : item.category === 'moderate'
                                  ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                  : item.category === 'unattempted'
                                  ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                                  : item.statusType === 'danger'
                                  ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                  : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {item.statusBadge}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setFullScreenSubtopicFilter('all');
                                setFullScreenChapterId(item.id);
                              }}
                              className="m3-tap-static w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 active:bg-slate-300/70 dark:bg-[#252830] dark:hover:bg-[#34374a] dark:active:bg-[#3e4258] border-0 ring-0 flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                              title="Open Full Screen Chapter View"
                              aria-label="Open Full Screen Chapter View"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              className="m3-tap-static w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 active:bg-slate-300/70 dark:bg-[#252830] dark:hover:bg-[#34374a] dark:active:bg-[#3e4258] border-0 ring-0 flex items-center justify-center text-slate-600 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                              aria-label="Toggle subtopics dropdown"
                            >
                              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                            </button>
                          </div>
                        </div>

                        {/* Expanded Subtopics Breakdown & AI Action Recommendation */}
                        {isExpanded && (
                          <div className="p-3 pt-1.5 space-y-2 bg-slate-50/70 dark:bg-black/20 text-[#1f1f1f] dark:text-[#e3e3e3]">
                            <div className="flex items-center justify-between gap-1 flex-wrap">
                              <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 uppercase tracking-wider block">
                                {isSingleChapter && performanceFilter !== 'all'
                                  ? `Filtered Concepts (${displayedSubItems.length} of ${subItems.length}):`
                                  : `Subtopic Concept Breakdown (${subItems.length}):`}
                              </span>
                              <div className="flex items-center gap-2">
                                {isSingleChapter && performanceFilter !== 'all' && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPerformanceFilter('all');
                                    }}
                                    className="text-[10px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] hover:bg-[#0b57d0]/10 dark:hover:bg-[#a8c7fa]/10 active:scale-95 px-2 py-0.5 rounded-full transition-all cursor-pointer"
                                  >
                                    Show All {subItems.length} Concepts
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {displayedSubItems.length > 0 ? (
                                displayedSubItems.map((sub: any, sIdx: number) => {
                                  return (
                                    <div
                                      key={sIdx}
                                      role="button"
                                      tabIndex={0}
                                      onClick={() => handleOpenSubtopicQuestions(sub)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          handleOpenSubtopicQuestions(sub);
                                        }
                                      }}
                                      className="m3-tap-card virtual-card-render bg-white dark:bg-[#1e2024] hover:bg-[#f8faff] dark:hover:bg-[#24272d] rounded-[20px] border-0 ring-1 ring-black/[0.04] dark:ring-white/[0.06] shadow-none overflow-hidden px-3 py-2.5 space-y-1.5 text-xs text-[#1f1f1f] dark:text-[#e3e3e3] cursor-pointer select-none"
                                      title={`Click to view questions & step-by-step solutions for ${sub.subtopic}`}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="font-bold text-slate-900 dark:text-zinc-100 truncate text-[11px]" title={sub.subtopic}>
                                          {sub.subtopic}
                                        </span>
                                        <span
                                          className={`px-2 py-0.5 rounded-full text-[9.5px] font-extrabold shrink-0 border-0 ring-0 ${
                                            sub.category === 'strong'
                                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                              : sub.category === 'moderate'
                                              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                              : sub.category === 'unattempted'
                                              ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                          }`}
                                        >
                                          {sub.statusBadge}
                                        </span>
                                      </div>

                                      {/* Question Chips */}
                                      <div className="flex flex-wrap items-center gap-1">
                                        {sub.questions.map((q: any) => {
                                          let chipStyle = 'bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300';
                                          let iconNode = <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-zinc-500 shrink-0 inline-block" />;
                                          if (q.isCorrect) {
                                            chipStyle = 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] font-bold';
                                            iconNode = <Check className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                                          } else if (q.isAttempted) {
                                            chipStyle = 'bg-rose-100 text-rose-600 dark:bg-rose-950/80 dark:text-rose-400 font-bold';
                                            iconNode = <X className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                                          }

                                          return (
                                            <button
                                              key={q.questionNumber}
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleOpenSubtopicQuestions(sub, q.questionNumber);
                                              }}
                                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] border-0 ring-0 cursor-pointer ${chipStyle}`}
                                              title={`View Q${q.questionNumber} Question & Solution`}
                                            >
                                              <span className="w-3 h-3 rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                                                {iconNode}
                                              </span>
                                              <span>Q{q.questionNumber}</span>
                                            </button>
                                          );
                                        })}
                                      </div>

                                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-zinc-400 pt-1">
                                        <span>{sub.correctCount}/{sub.totalQuestions} Correct</span>
                                        <span className="flex items-center gap-1 group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] font-medium transition-colors">
                                          <span>{sub.wrongCount} Wrong • {sub.skippedCount} Skipped</span>
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })
                              ) : (
                                <div className="col-span-full p-4 text-center text-xs text-slate-500 dark:text-zinc-400 bg-white dark:bg-[#1e2024] rounded-2xl border border-slate-200/60 dark:border-zinc-800">
                                  No concepts found matching the selected filter.
                                </div>
                              )}
                            </div>

                            {/* Embedded Sparkles Actionable Recommendation Box */}
                            <div className="p-3 rounded-2xl bg-[#d3e3fd]/70 dark:bg-[#004a77]/50 border border-[#0b57d0]/20 dark:border-[#a8c7fa]/25 shadow-xs flex items-start gap-2 text-xs text-[#1f1f1f] dark:text-[#e3e3e3] mt-1">
                              <Sparkles className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0 mt-0.5" />
                              <p className="leading-relaxed font-medium text-[11px] sm:text-xs">
                                {item.recommendation}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Stats Bar Footer - Single Row on Mobile & Desktop */}
                      <div className="px-3 sm:px-4 pt-1 pb-2.5 flex items-center justify-between gap-1.5 sm:gap-2 text-xs text-slate-600 dark:text-zinc-400 bg-transparent flex-nowrap">
                        {/* Compact Score on the Left */}
                        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 whitespace-nowrap" title="Chapter Score">
                          <Award className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2.2] shrink-0" />
                          <span className="font-semibold text-slate-600 dark:text-zinc-400 text-[10px] sm:text-[11px]">Score:</span>
                          <span className="text-xs sm:text-sm font-black font-mono tracking-tight text-[#0b57d0] dark:text-[#a8c7fa]">
                            {item.correctCount}/{item.totalQuestions}
                          </span>
                          <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 dark:text-zinc-400">
                            ({item.accuracy}%)
                          </span>
                        </div>

                        {/* Plain Correct, Wrong, Skipped Tags at Bottom Right Corner */}
                        <div className="inline-flex items-center gap-1 sm:gap-2 bg-transparent border-0 ring-0 text-[9.5px] sm:text-[11px] font-medium text-[#1f1f1f] dark:text-[#e3e3e3] flex-nowrap whitespace-nowrap shrink-0 ml-auto">
                          {/* Correct */}
                          <div className="flex items-center gap-0.5 sm:gap-1" title="Correct Questions">
                            <CheckCircle2 className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] stroke-[2.2] shrink-0" />
                            <span>
                              <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{item.correctCount}</strong> Correct
                            </span>
                          </div>

                          <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                          {/* Wrong */}
                          <div className="flex items-center gap-0.5 sm:gap-1" title="Wrong Questions">
                            <XCircle className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-rose-500 dark:text-rose-400 stroke-[2.2] shrink-0" />
                            <span>
                              <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{item.wrongCount}</strong> Wrong
                            </span>
                          </div>

                          <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                          {/* Skipped */}
                          <div className="flex items-center gap-0.5 sm:gap-1" title="Skipped Questions">
                            <MinusCircle className="w-2.5 h-2.5 sm:w-3.5 sm:h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6] stroke-[2.2] shrink-0" />
                            <span>
                              <strong className="font-extrabold text-[#1f1f1f] dark:text-[#e3e3e3]">{item.skippedCount}</strong> Skipped
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="col-span-full p-8 text-center text-xs text-slate-500 dark:text-zinc-400 bg-transparent border-0 shadow-none">
                  No items match the selected filter tab.
                </div>
              )}
            </div>
          )}
        </div>
        {/* ==================================================================== */}
        {/* 5. THETA AI DIAGNOSTIC REMEDIAL COURSE & STUDY GENERATOR             */}
        {/* ==================================================================== */}
        {isThetaAiEnabled && (
        <div className="bg-transparent border-0 border-b border-slate-100 dark:border-zinc-800/70 shadow-none px-1 py-2 pb-6 space-y-4">
          {/* Header Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] flex items-center justify-center font-bold shrink-0 shadow-xs">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-zinc-100 tracking-tight">
                    Generate Structured Remedial Course with Theta
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-[#0b57d0]/10 text-[#0b57d0] dark:text-[#a8c7fa]">
                    6-Module Masterclass
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Theta will compile diagnostic derivations, formula sheets, theory proofs, and target practice problems for your weak areas.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleGenerateThetaMaterial}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#041e49] active:scale-95 text-xs sm:text-sm font-bold rounded-full border-0 ring-0 shadow-xs hover:shadow-sm transition-[transform,opacity,background-color,color] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              <span>Start Theta Study Session</span>
            </button>
          </div>

          {/* Prompt Bar */}
          <div className="pt-2 border-t border-slate-100 dark:border-[#2c3040] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="theta-extra-addons-input"
                className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-zinc-300"
              >
                <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>Describe your needs / extra add-ons</span>
                <span className="text-[11px] font-medium text-slate-400">(optional)</span>
              </label>
              {extraAddonsPrompt.trim() && (
                <button
                  type="button"
                  onClick={() => setExtraAddonsPrompt('')}
                  className="text-[11px] font-semibold text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <div className="relative">
              <input
                ref={promptBarInputRef}
                id="theta-extra-addons-input"
                type="text"
                value={extraAddonsPrompt}
                onChange={(e) => setExtraAddonsPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleGenerateThetaMaterial();
                  }
                }}
                placeholder="Describe your needs / extra add-ons (optional)..."
                className="w-full pl-4 pr-12 py-2.5 rounded-full bg-[#eaedf3] dark:bg-[#2c3040] text-xs sm:text-sm text-slate-900 dark:text-zinc-100 placeholder-slate-400 dark:placeholder-zinc-500 border border-slate-300 dark:border-zinc-700 outline-none shadow-xs transition-[transform,opacity,background-color,color]"
              />

              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center">
                <button
                  type="button"
                  onClick={handleGenerateThetaMaterial}
                  className="w-8 h-8 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#041e49] flex items-center justify-center transition-[transform,opacity,background-color,color] active:scale-95 shadow-xs cursor-pointer shrink-0 border-0 ring-0"
                  title="Send prompt to Theta"
                  aria-label="Generate Course with Theta"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
        )}
      </main>

      {/* ==================================================================== */}
      {/* FULL-PAGE CHAPTER CONCEPTS ANALYSIS VIEW                             */}
      {/* ==================================================================== */}
      {fullScreenChapter && (
        <div
          role="region"
          aria-label={`Full Page Analysis for ${fullScreenChapter.topic}`}
          className="fixed inset-0 z-[60] bg-white dark:bg-[#0b0c10] text-[#1f1f1f] dark:text-[#e3e3e3] overflow-y-auto overscroll-y-contain flex flex-col font-sans select-text [scrollbar-width:thin] animate-in fade-in duration-150"
        >
          {/* Transparent Clean Header Banner - Seamless with Page Body (No border line, plain surface) */}
          <header className="sticky top-0 z-30 bg-white dark:bg-[#0b0c10] shadow-none border-none border-0 shrink-0">
            <div className="max-w-[1750px] w-full mx-auto px-3 sm:px-6 lg:px-8 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.45rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] pb-2.5 sm:pb-3.5">
              <div className="flex items-center justify-between gap-3 px-0.5 py-1">
                {/* Left: Back Arrow ("back array"), Chapter Title & Badges */}
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setFullScreenChapterId(null)}
                    className="p-1.5 -ml-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-800 dark:text-zinc-100 border-none bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95 shrink-0"
                    title="Back to Analysis"
                    aria-label="Back"
                  >
                    <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
                  </button>
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <h1 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white truncate max-w-[200px] xs:max-w-xs sm:max-w-none tracking-tight">
                      {fullScreenChapter.topic}
                    </h1>
                    <span className="px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-xs font-extrabold bg-[#0b57d0]/10 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0">
                      {fullScreenChapter.subtopicItems.length} Concepts
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-xs font-extrabold border-0 ring-0 shrink-0 ${
                        fullScreenChapter.category === 'strong'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          : fullScreenChapter.category === 'moderate'
                          ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                          : fullScreenChapter.category === 'unattempted'
                          ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                          : fullScreenChapter.statusType === 'danger'
                          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {fullScreenChapter.statusBadge}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </header>

          {/* Main Full-Page Body Container with Pure White Background */}
          <main className="flex-1 max-w-[1750px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-3 pb-[calc(7.5rem+env(safe-area-inset-bottom,0px))] md:pb-12 space-y-4">
            {/* 1. Mastery Breakdown & Filter Controls Card */}
            <div className="px-1 py-2.5 pb-4 bg-transparent border-0 border-b border-slate-100 dark:border-zinc-800/70 shadow-none space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {/* Multi-Segment Concept Progress Bar & Mastery Counters */}
                <div className="flex-1 max-w-lg">
                  {/* Strong & Practice Pill Tag Shifted Above Metric Pill */}
                  <div className="inline-flex items-center gap-2.5 sm:gap-3 px-3 py-1 mb-2 rounded-full bg-[#f0f4f9] dark:bg-[#282a30] text-[11px] font-semibold shrink-0">
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <strong className="font-extrabold text-emerald-800 dark:text-emerald-200">{fullScreenChapter.strongSubtopicsCount}</strong> Strong
                    </span>

                    <span className="text-[#5e5e5e] dark:text-[#9aa0a6] font-medium">•</span>

                    <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                      <span className="w-2 h-2 rounded-full bg-rose-500" />
                      <strong className="font-extrabold text-rose-800 dark:text-rose-200">{fullScreenChapter.practiceSubtopicsCount}</strong> Practice
                    </span>
                  </div>

                  {/* Multi-Segment Concept Progress Bar (Metric Pill) */}
                  <div className="w-full h-2 bg-slate-200/80 dark:bg-zinc-800 rounded-full overflow-hidden flex">
                    {fullScreenChapter.strongSubtopicsCount > 0 && (
                      <div
                        style={{ width: `${(fullScreenChapter.strongSubtopicsCount / (fullScreenChapter.subtopicItems.length || 1)) * 100}%` }}
                        className="bg-emerald-500 h-full"
                        title={`${fullScreenChapter.strongSubtopicsCount} Strong Concepts`}
                      />
                    )}
                    {fullScreenChapter.practiceSubtopicsCount > 0 && (
                      <div
                        style={{ width: `${(fullScreenChapter.practiceSubtopicsCount / (fullScreenChapter.subtopicItems.length || 1)) * 100}%` }}
                        className="bg-rose-500 h-full"
                        title={`${fullScreenChapter.practiceSubtopicsCount} Needs Practice`}
                      />
                    )}
                    {fullScreenChapter.unattemptedSubtopicsCount > 0 && (
                      <div
                        style={{ width: `${(fullScreenChapter.unattemptedSubtopicsCount / (fullScreenChapter.subtopicItems.length || 1)) * 100}%` }}
                        className="bg-slate-300 dark:bg-zinc-600 h-full"
                        title={`${fullScreenChapter.unattemptedSubtopicsCount} Unattempted`}
                      />
                    )}
                  </div>

                  {/* Correct, Wrong, Skipped Tags Under Metric Pill */}
                  <p className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 truncate flex items-center gap-1.5 mt-2">
                    <span>{fullScreenChapter.correctCount}/{fullScreenChapter.totalQuestions} Correct ({fullScreenChapter.accuracy}%)</span>
                    <span>•</span>
                    <span>{fullScreenChapter.wrongCount} Wrong</span>
                    <span>•</span>
                    <span>{fullScreenChapter.skippedCount} Skipped</span>
                  </p>
                </div>

                {/* Concept Filter Pills - Restored to Previous Colored Capsule Style */}
                <div className="flex items-center bg-slate-100/80 dark:bg-[#141619] p-1 rounded-full gap-0.5 sm:gap-1 border border-slate-300 dark:border-zinc-700 shadow-xs max-w-full overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden shrink-0 flex-nowrap">
                  <button
                    type="button"
                    onClick={() => setFullScreenSubtopicFilter('all')}
                    className={`px-2.5 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      fullScreenSubtopicFilter === 'all'
                        ? 'bg-white dark:bg-[#282a30] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    All ({fullScreenChapter.subtopicItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFullScreenSubtopicFilter('strong')}
                    className={`px-2.5 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      fullScreenSubtopicFilter === 'strong'
                        ? 'bg-emerald-500 text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Strong ({fullScreenChapter.strongSubtopicsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFullScreenSubtopicFilter('practice')}
                    className={`px-2.5 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                      fullScreenSubtopicFilter === 'practice'
                        ? 'bg-amber-500 text-white shadow-xs'
                        : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    Needs Practice ({fullScreenChapter.practiceSubtopicsCount})
                  </button>
                  {fullScreenChapter.unattemptedSubtopicsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setFullScreenSubtopicFilter('unattempted')}
                      className={`px-2.5 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer border-0 ring-0 whitespace-nowrap shrink-0 ${
                        fullScreenSubtopicFilter === 'unattempted'
                          ? 'bg-slate-600 dark:bg-zinc-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      Unattempted ({fullScreenChapter.unattemptedSubtopicsCount})
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* 2. Actionable Revision / AI Recommendation with Solid High-Contrast Card */}
            {fullScreenChapter.recommendation && (
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#f0f4f9]/70 dark:bg-[#16181d] border-0 shadow-none flex items-start gap-3">
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#d3e3fd] dark:bg-[#004a77] text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center shrink-0 mt-0.5 shadow-none">
                  <Sparkles className="w-4 h-4 stroke-[2.2]" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] uppercase tracking-wider mb-0.5">
                    Concept Recommendation
                  </div>
                  <p className="leading-relaxed font-medium text-xs sm:text-sm text-[#1f1f1f] dark:text-[#e3e3e3]">
                    {fullScreenChapter.recommendation}
                  </p>
                </div>
              </div>
            )}

            {/* 3. Comprehensive Subtopics Grid with Crisp Elevated Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
              {fullScreenDisplayedSubtopics.length > 0 ? (
                fullScreenDisplayedSubtopics.map((sub: any, sIdx: number) => (
                  <div
                    key={sIdx}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleOpenSubtopicQuestions(sub)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleOpenSubtopicQuestions(sub);
                      }
                    }}
                    className="m3-tap-card virtual-card-render bg-[#f6f8fc] dark:bg-[#16181d] hover:bg-[#edf2fa] dark:hover:bg-[#1d2026] rounded-[22px] border-0 ring-1 ring-black/[0.04] dark:ring-white/[0.06] shadow-none overflow-hidden px-3 py-3 flex flex-col justify-between gap-3 cursor-pointer select-none"
                    title={`Click to view questions & step-by-step solutions for ${sub.subtopic}`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <h4 className="font-bold text-slate-900 dark:text-zinc-100 text-xs sm:text-sm line-clamp-1" title={sub.subtopic}>
                          {sub.subtopic}
                        </h4>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 border-0 ring-0 ${
                            sub.category === 'strong'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : sub.category === 'moderate'
                              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : sub.category === 'unattempted'
                              ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {sub.statusBadge}
                        </span>
                      </div>

                      {/* Question Chips */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sub.questions.map((q: any) => {
                          let chipStyle = 'bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300';
                          let iconNode = <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-zinc-500 shrink-0 inline-block" />;
                          if (q.isCorrect) {
                            chipStyle = 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] font-bold';
                            iconNode = <Check className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                          } else if (q.isAttempted) {
                            chipStyle = 'bg-rose-100 text-rose-600 dark:bg-rose-950/80 dark:text-rose-400 font-bold';
                            iconNode = <X className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                          }

                          return (
                            <button
                              key={q.questionNumber}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenSubtopicQuestions(sub, q.questionNumber);
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] border-0 ring-0 cursor-pointer ${chipStyle}`}
                              title={`View Q${q.questionNumber} Question & Solution`}
                            >
                              <span className="w-3 h-3 rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                                {iconNode}
                              </span>
                              <span>Q{q.questionNumber}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400 pt-1.5">
                      <span className="font-semibold text-slate-700 dark:text-zinc-300">{sub.correctCount}/{sub.totalQuestions} Correct</span>
                      <span className="flex items-center gap-1 font-medium">
                        <span>{sub.wrongCount} Wrong • {sub.skippedCount} Skipped</span>
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-span-full p-8 text-center text-xs text-slate-500 dark:text-zinc-400 bg-slate-50 dark:bg-[#1e2024] rounded-[24px] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  No concepts found matching the selected filter.
                </div>
              )}
            </div>
          </main>
        </div>
      )}

      {/* ========================================================
          FULL-PAGE / MODAL SUBTOPIC QUESTIONS & SOLUTIONS POPUP
          (Layout matching OMR Evaluation Table & Image BD0216AD)
          ======================================================== */}
      {selectedSubtopicQuestionsModal && (
        <div
          role="dialog"
          aria-label={`Questions & Solutions for ${selectedSubtopicQuestionsModal.subtopic}`}
          className="fixed inset-0 z-[70] bg-white dark:bg-[#0b0c10] text-[#1f1f1f] dark:text-[#e3e3e3] overflow-y-auto overscroll-y-contain flex flex-col font-sans select-text [scrollbar-width:thin] animate-in fade-in duration-150"
        >
          {/* Header Bar - Seamless with Page Body (No border line, plain surface) */}
          <header className="sticky top-0 z-30 bg-white dark:bg-[#0b0c10] shadow-none border-none border-0 shrink-0">
            <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.45rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] pb-2.5 sm:pb-3.5">
              <div className="flex items-center justify-between gap-3 px-0.5 py-1">
                {/* Left: Back Arrow ("back array"), Subtopic Title & Metrics */}
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setSelectedSubtopicQuestionsModal(null)}
                    className="p-1.5 -ml-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-800 dark:text-zinc-100 border-none bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95 shrink-0"
                    title="Back to Chapter"
                    aria-label="Back"
                  >
                    <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white truncate max-w-[200px] xs:max-w-xs sm:max-w-none tracking-tight">
                        {selectedSubtopicQuestionsModal.subtopic}
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-xs font-extrabold bg-[#0b57d0]/10 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0">
                        {selectedSubtopicQuestionsModal.chapter}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10.5px] sm:text-xs font-extrabold border-0 ring-0 shrink-0 ${
                          selectedSubtopicQuestionsModal.subtopicItem.category === 'strong'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : selectedSubtopicQuestionsModal.subtopicItem.category === 'moderate'
                            ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : selectedSubtopicQuestionsModal.subtopicItem.category === 'unattempted'
                            ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {selectedSubtopicQuestionsModal.subtopicItem.statusBadge}
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs text-slate-600 dark:text-zinc-300 font-medium truncate flex items-center gap-1.5 mt-0.5">
                      <span>
                        <strong className="font-bold text-[#0b57d0] dark:text-[#a8c7fa]">{selectedSubtopicQuestionsModal.subtopicItem.correctCount}/{selectedSubtopicQuestionsModal.subtopicItem.totalQuestions}</strong> Correct
                      </span>
                      <span>•</span>
                      <span>
                        <strong className="font-bold text-rose-600 dark:text-rose-400">{selectedSubtopicQuestionsModal.subtopicItem.wrongCount}</strong> Wrong
                      </span>
                      <span>•</span>
                      <span>
                        <strong className="font-bold text-slate-700 dark:text-zinc-200">{selectedSubtopicQuestionsModal.subtopicItem.skippedCount}</strong> Skipped
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </header>

          {/* Main Content Area */}
          <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 pb-[calc(7.5rem+env(safe-area-inset-bottom,0px))] md:pb-12 space-y-4">
            {/* Quick Diagnostic / Recommendation Banner with Solid High-Contrast Card */}
            {selectedSubtopicQuestionsModal.subtopicItem.recommendation && (
              <div className="p-3.5 sm:p-4 rounded-2xl bg-[#f0f4f9]/70 dark:bg-[#16181d] border-0 shadow-none flex items-start gap-3">
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#d3e3fd] dark:bg-[#004a77] text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center shrink-0 mt-0.5 shadow-none">
                  <Sparkles className="w-4 h-4 stroke-[2.2]" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] uppercase tracking-wider mb-0.5">
                    Concept Recommendation
                  </div>
                  <p className="leading-relaxed font-medium text-xs sm:text-sm text-[#1f1f1f] dark:text-[#e3e3e3]">
                    {selectedSubtopicQuestionsModal.subtopicItem.recommendation}
                  </p>
                </div>
              </div>
            )}

            {/* Quick Question Jump Pill Bar (if multiple questions in subtopic) */}
            {selectedSubtopicQuestionsModal.subtopicItem.questions.length > 1 && (
              <div className="px-2 py-2.5 bg-[#f0f4f9] dark:bg-[#1e2024] rounded-full shadow-none border-0 flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <span className="text-xs font-bold text-slate-500 dark:text-zinc-400 shrink-0 ml-1">
                  Questions ({selectedSubtopicQuestionsModal.subtopicItem.questions.length}):
                </span>
                {selectedSubtopicQuestionsModal.subtopicItem.questions.map((qMeta) => {
                  let chipStyle = 'bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300';
                  let iconNode = <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-zinc-500 shrink-0 inline-block" />;
                  if (qMeta.isCorrect) {
                    chipStyle = 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff] font-bold';
                    iconNode = <Check className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                  } else if (qMeta.isAttempted) {
                    chipStyle = 'bg-rose-100 text-rose-600 dark:bg-rose-950/80 dark:text-rose-400 font-bold';
                    iconNode = <X className="w-2.5 h-2.5 stroke-[3] shrink-0" />;
                  }

                  return (
                    <button
                      key={qMeta.questionNumber}
                      type="button"
                      onClick={() => {
                        const el = document.getElementById(`subtopic-q-${qMeta.questionNumber}`);
                        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs cursor-pointer border-0 ring-0 hover:scale-105 active:scale-95 transition-[transform,opacity,background-color,color] shrink-0 ${chipStyle}`}
                      title={`Jump to Question ${qMeta.questionNumber}`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center shrink-0">
                        {iconNode}
                      </span>
                      <span>Q{qMeta.questionNumber}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Questions List Rendered in exact OMR Evaluation Table Layout */}
            <div className="space-y-4">
              {selectedSubtopicQuestionsModal.subtopicItem.questions.map((qMeta) => {
                const qNum = qMeta.questionNumber;
                const qDetail = questionDetails.find((qd) => qd.questionNumber === qNum) || questionDetails[qNum - 1];
                const rawQ = qDetail?.question || null;
                const q = rawQ ? interpolateQuestionWithFixedVars(rawQ) : null;
                const { correctOpt, userOpt } = computeQuestionLetters(q, qDetail);

                return (
                  <div
                    key={qNum}
                    id={`subtopic-q-${qNum}`}
                    className="bg-transparent px-1 py-4 pb-6 space-y-4 scroll-mt-24 ring-0 shadow-none border-0 border-b border-slate-100 dark:border-zinc-800/70"
                  >
                    {/* Question Statement Header */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 sm:gap-2.5">
                          <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-100">
                            Question {qNum}:
                          </span>
                          {qDetail?.isCorrect ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300">
                              <Check className="w-3 h-3 stroke-[3]" />
                              Correct
                            </span>
                          ) : qDetail?.isAttempted ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full text-xs font-extrabold bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300">
                              <X className="w-3 h-3 stroke-[3]" />
                              Incorrect
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full text-xs font-extrabold bg-slate-200/80 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                              Skipped
                            </span>
                          )}
                        </div>

                        {qDetail?.timeSpentSeconds ? (
                          <span className="text-xs sm:text-sm font-semibold text-slate-500 dark:text-zinc-400 flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {qDetail.timeSpentSeconds}s
                          </span>
                        ) : null}
                      </div>

                      {/* Question Text Box matching Test Result View font size [18px] sm:[19px] */}
                      <div className="p-4 sm:p-5 rounded-[24px] bg-[#f0f4f9] dark:bg-[#141619] border-0 text-[18px] sm:text-[19px] text-[#1f1f1f] dark:text-[#e3e3e3] font-medium leading-relaxed overflow-x-auto">
                        {q ? (
                          <MathRenderer text={q.text || (q as any).question || ''} />
                        ) : (
                          <span>Question #{qNum}</span>
                        )}
                      </div>

                      {(q?.imageUrl || q?.imageUrls) && (
                        <QuestionDiagramViewer
                          imageUrl={q.imageUrl}
                          imageUrls={q.imageUrls}
                          imageWidths={q.imageWidths}
                          alt={`Question ${qNum} Diagram`}
                          width={q.imageWidth}
                        />
                      )}
                    </div>

                    {/* Options List matching Test Result View font size [17px] sm:[18px] */}
                    {q?.options && q.options.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {q.options.map((optText, optIdx) => {
                            const letter = String.fromCharCode(65 + optIdx);
                            const isActualCorrect = letter === correctOpt;
                            const isUserMarked = letter === userOpt;

                            let optionClasses = 'bg-white dark:bg-[#1e2024] text-[#1f1f1f] dark:text-[#e3e3e3] font-medium border border-slate-300 dark:border-zinc-700 shadow-none';
                            let badgeClasses = 'bg-white dark:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] border border-slate-300 dark:border-zinc-700';

                            if (isActualCorrect) {
                              optionClasses = 'bg-[#d3e3fd]/80 dark:bg-[#004a77]/60 text-[#041e49] dark:text-[#c2e7ff] font-bold border border-[#0b57d0] dark:border-[#a8c7fa] shadow-none';
                              badgeClasses = 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49] font-black border-0 ring-0';
                            } else if (isUserMarked && !isActualCorrect) {
                              optionClasses = 'bg-rose-100/90 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200 font-bold border border-rose-600 dark:border-rose-400 shadow-none';
                              badgeClasses = 'bg-rose-600 dark:bg-rose-500 text-white font-black border-0 ring-0';
                            }

                            return (
                              <div
                                key={optIdx}
                                style={{ borderWidth: '1px' }}
                                className={`p-3 sm:p-3.5 rounded-[20px] sm:rounded-[24px] flex items-start gap-3 transition-[transform,opacity,background-color,color] text-left ${optionClasses}`}
                              >
                                <div
                                  className={`w-7 h-7 sm:w-7.5 sm:h-7.5 rounded-full font-mono font-bold flex items-center justify-center shrink-0 text-xs mt-0.5 ${badgeClasses}`}
                                >
                                  {letter}
                                </div>

                                <div className="flex-1 min-w-0 pt-0.5 overflow-x-auto text-[17px] sm:text-[18px] font-medium leading-snug">
                                  <MathRenderer text={optText} />
                                </div>

                                {isUserMarked && (
                                  <span
                                    className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full shrink-0 mt-0.5 ${
                                      isActualCorrect
                                        ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49]'
                                        : 'bg-rose-600 text-white dark:bg-rose-500'
                                    }`}
                                  >
                                    Your Answer
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Step-by-Step Derivation & Explanation matching Test Result View font size [18px] sm:[19px] */}
                    <div className="space-y-2 py-1 pt-2">
                      <div className="flex items-center gap-2 text-[#0b57d0] dark:text-[#a8c7fa]">
                        <div className="w-6 h-6 rounded-full bg-[#0b57d0]/10 dark:bg-[#004a77]/30 flex items-center justify-center shrink-0">
                          <Lightbulb className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                        </div>
                        <span className="text-xs sm:text-sm font-bold uppercase tracking-wider">
                          Step-by-Step Solution Derivation
                        </span>
                      </div>

                      <div className="text-[18px] sm:text-[19px] font-medium leading-relaxed text-[#1f1f1f] dark:text-[#e3e3e3] pl-3.5 border-l-2 border-[#0b57d0]/40 dark:border-[#a8c7fa]/40 overflow-x-auto">
                        {q && getQuestionExplanation(q) ? (
                          <MathRenderer text={getQuestionExplanation(q)} />
                        ) : (
                          <p className="italic text-slate-500 dark:text-zinc-400">
                            Standard mathematical solution for {qDetail?.topic || 'Mathematics'}. Correct option is {correctOpt}.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Question Formula / Hint matching eye-friendly font size */}
                    {q?.hint && (
                      <div className="p-4 rounded-[28px] bg-amber-50/80 dark:bg-amber-950/30 shadow-none border-0 text-[18px] sm:text-[19px] font-medium text-amber-950 dark:text-amber-200 flex items-start gap-3">
                        <Sparkles className="w-4.5 h-4.5 shrink-0 text-amber-500 mt-1" />
                        <div className="overflow-x-auto space-y-0.5">
                          <span className="font-bold text-xs sm:text-sm block uppercase tracking-wider text-amber-800 dark:text-amber-300">
                            Key Formula / Hint:
                          </span>
                          <MathRenderer text={q.hint} />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </main>
        </div>
      )}

      {/* Leaderboard Modal */}
      <TestLeaderboardModal
        isOpen={isLeaderboardOpen}
        test={{
          ...(test || { id: attempt.testId, title: attempt.testTitle, questions: [] }),
          id: test?.id || attempt.testId,
          title: test?.title || attempt.testTitle,
          paperRevision: resolvedLbPaperRev,
          ...(resolvedLbBatchId ? { batchId: resolvedLbBatchId } : {}),
        } as MathTest}
        currentUser={attempt.userId ? ({ uid: attempt.userId } as any) : null}
        onClose={() => setIsLeaderboardOpen(false)}
      />
    </div>
  );
};
