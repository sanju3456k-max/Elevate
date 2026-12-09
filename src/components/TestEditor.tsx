import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  studioTabVariants,
  studioBackdropVariants,
  studioModalVariants,
  studioFadeVariants,
  gpuAcceleratedStyle,
  gpuTransformStyle
} from '../lib/animationConfig';
import { triggerBlobDownload, triggerSystemPrint } from '../lib/omrPrintDownload';
import { setAppThemeColor } from '../lib/appThemeColor';
import { secureStorage } from '../lib/secureStorage';
import { useApp } from '../lms/LmsContext';
import { syncNativeStatusBarTheme } from '../lib/nativeHardwareBridge';
import {
  computePaperStructureSignature,
  resolveTestPaperVersion,
  diffTestQuestionsForRevision,
  getBatchScopedTestId,
  getSourceTestId,
  type QuestionRevisionDiff,
} from '../utils/testIdentity';
import { 
  Save, 
  Eye, 
  EyeOff,
  BookOpen, 
  Undo2, 
  Redo2, 
  MoreVertical, 
  Columns, 
  FileCode, 
  FileText, 
  Copy, 
  Check, 
  ChevronLeft, 
  ChevronRight, 
  AlertCircle,
  ZoomIn,
  Compass,
  ChevronDown,
  ChevronUp,
  GripVertical,
  X,
  Sparkles,
  FileUp,
  Upload,
  Download,
  AlertTriangle,
  Sliders,
  SlidersHorizontal,
  Trash2,
  Code2,
  Printer,
  RotateCcw,
  Search,
  Clipboard,
  ClipboardCheck,
  Filter,
  Lightbulb,
  History,
  Clock,
  Package,
  Plus,
  PlusCircle,
  Play,
  ArrowUpDown,
  ArrowLeft,
  Camera,
  Image as ImageIcon,
  Wand2,
  Share2,
  LayoutGrid,
  MoveRight,
  Unlock,
  Lock,
  Loader2,
  Sun,
  Moon,
} from 'lucide-react';
import { parseAssessmentJsonFaultTolerant, repairJsonBackslashes } from '../utils/jsonFaultTolerantParser';
import { 
  parseTestFromText, 
  formatTestToText, 
  parseQuestionFromText, 
  formatQuestionToText, 
  isJsonFormat,
  SAMPLE_DYNAMIC_TEST_TEMPLATE,
  SAMPLE_DYNAMIC_TEST_QUESTIONS
} from '../utils/testFormatConverter';
import { encodeTestToShareUrl, createShareUrlAsync } from '../utils/shareUtils';
import { MathRenderer } from './MathRenderer';
import { interpolateQuestionWithFixedVars } from '../lib/dynamicMathEngine/localMathEngine';
import {
  validateQuestionEngineCompatibility,
  buildCanonicalAiAuthoringPrompt,
  type AiPromptVariant,
} from '../lib/dynamicMathEngine/engineContract';
import { OmrQuestionPaper } from './OmrQuestionPaper';
import { QuestionDiagramViewer } from './QuestionDiagramViewer';
import { EditorDiagramResizable } from './EditorDiagramResizable';
import { DiagramPickerModal } from './DiagramPickerModal';
import { normalizeDiagramUrl } from '../lib/diagramPresets';
import { isMcqQuestion, checkIsOptionCorrect, type MathTest, type MathQuestion, type MathTopic, type DifficultyLevel, type QuestionPaperLayout } from '../types';
import { DEFAULT_TOPICS, getSavedCustomTopics, saveCustomTopic, getAllAvailableTopics } from '../utils/topics';
import { generateProceduralExamSvg } from '../utils/diagramSynthesizer';
import type { User } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { getCachedAuthUser, loadFullTestOnDemand } from '../lib/storage';
import { useScrollLock } from '../hooks/useScrollLock';
import { useBackHandler } from '../hooks/useBackNavigation';
import { APP_STYLES } from './ui/AppStyles';

interface TestEditorProps {
  initialTest?: MathTest | null;
  initialOpenAiPrompt?: boolean;
  allTests?: MathTest[];
  currentUser: User | null;
  onSaveTest: (
    test: MathTest,
    options?: { mode?: 'local_only' | 'revise' | 'new_session'; targetBatchIds?: string[] }
  ) => void;
  onDeleteTest?: (testId: string) => void;
  onCancel: () => void;
  onExportJson?: (test: MathTest, format?: 'txt' | 'json') => void;
  onImportTests?: (imported: MathTest[]) => void;
  onOpenCustomPanel?: () => void;
  onUnloadTest?: () => void;
  onStartTest?: (test: MathTest, mode?: 'timed' | 'practice') => void;
}

export function formatQuestionCompact(q: Partial<MathQuestion>): Record<string, any> {
  const isMcq = Array.isArray(q.options) && q.options.length > 0;
  const result: Record<string, any> = {
    text: q.text || '',
  };

  // Preserve question-specific topic and subtopic
  const effTopic = (typeof q.topic === 'string' && q.topic.trim())
    ? q.topic.trim()
    : (typeof q.qtopic === 'string' && q.qtopic.trim() ? q.qtopic.trim() : undefined);
  if (effTopic) {
    result.topic = effTopic;
  }
  if (q.subtopic && typeof q.subtopic === 'string' && q.subtopic.trim()) {
    result.subtopic = q.subtopic.trim();
  }

  if (isMcq) {
    result.options = q.options!.map((o: any) => String(o));
  }

  // Clean correctAnswer: 0-based integer index for MCQ, or number/string
  if (isMcq && q.options && q.options.length > 0) {
    let numIdx = 0;
    const rawAns = q.correctAnswer;
    if (typeof rawAns === 'number' && Number.isInteger(rawAns)) {
      numIdx = rawAns;
    } else if (typeof rawAns === 'string' && /^[0-9]+$/.test(rawAns.trim())) {
      numIdx = parseInt(rawAns.trim(), 10);
    } else if (typeof rawAns === 'string') {
      const lower = rawAns.trim().toLowerCase();
      if (lower === 'a' || lower === 'option a' || lower === '(a)' || lower === 'a)') numIdx = 0;
      else if (lower === 'b' || lower === 'option b' || lower === '(b)' || lower === 'b)') numIdx = 1;
      else if (lower === 'c' || lower === 'option c' || lower === '(c)' || lower === 'c)') numIdx = 2;
      else if (lower === 'd' || lower === 'option d' || lower === '(d)' || lower === 'd)') numIdx = 3;
      else {
        const found = q.options!.findIndex((o: any) => String(o).trim().toLowerCase() === lower);
        if (found >= 0) numIdx = found;
      }
    }
    if (numIdx < 0 || numIdx >= q.options.length) numIdx = 0;
    result.correctAnswer = numIdx;
  } else {
    result.correctAnswer = q.correctAnswer !== undefined && q.correctAnswer !== null ? q.correctAnswer : 0;
  }

  // Clean explanation without redundant solution property
  result.explanation = q.explanation || q.solution || '';

  // ONLY attach image fields if an actual real image/diagram is present (no empty strings or empty arrays)
  const validImageUrl = typeof q.imageUrl === 'string' && q.imageUrl.trim() ? q.imageUrl.trim() : undefined;
  if (validImageUrl) {
    result.imageUrl = validImageUrl;
    if (typeof q.imageWidth === 'number' && q.imageWidth > 0) {
      result.imageWidth = Math.round(q.imageWidth);
    }
  }

  if (Array.isArray(q.imageUrls)) {
    const validUrls = q.imageUrls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0);
    if (validUrls.length > 0) {
      result.imageUrls = validUrls;
      if (Array.isArray(q.imageWidths) && q.imageWidths.some((w) => typeof w === 'number' && w > 0)) {
        result.imageWidths = q.imageWidths;
      }
    }
  }

  // Retain teacher's custom question paper layout overrides (grid layout, break before, allow split/no break)
  if (q.paperLayout && typeof q.paperLayout === 'object') {
    const cleanLayout: Record<string, any> = {};
    if (q.paperLayout.optionLayout && q.paperLayout.optionLayout !== 'auto') {
      cleanLayout.optionLayout = q.paperLayout.optionLayout;
    }
    if (q.paperLayout.breakBefore && q.paperLayout.breakBefore !== 'none') {
      cleanLayout.breakBefore = q.paperLayout.breakBefore;
    }
    if (q.paperLayout.keepTogether === false) {
      cleanLayout.keepTogether = false;
    }
    if (typeof q.paperLayout.imageWidth === 'number' && q.paperLayout.imageWidth > 0) {
      cleanLayout.imageWidth = Math.round(q.paperLayout.imageWidth);
    }
    if (Array.isArray(q.paperLayout.imageWidths) && q.paperLayout.imageWidths.some((w: any) => typeof w === 'number' && w > 0)) {
      cleanLayout.imageWidths = q.paperLayout.imageWidths;
    }
    if (typeof q.paperLayout.imageUrl === 'string' && q.paperLayout.imageUrl.trim()) {
      cleanLayout.imageUrl = q.paperLayout.imageUrl.trim();
    }
    if (Object.keys(cleanLayout).length > 0) {
      result.paperLayout = cleanLayout;
    }
  }

  return result;
}

export function formatTestCompact(
  title: string,
  topic: string,
  time: number,
  questions: (MathQuestion | any)[]
): Record<string, any> {
  return {
    title: title || 'New Mathematics Assessment',
    topic: topic || 'Matrices and Determinants',
    time: typeof time === 'number' && time > 0 ? time : 15,
    questions: (questions || []).map(formatQuestionCompact),
  };
}

export function normalizeQuestion(raw: any, index: number): MathQuestion {
  if (!raw) {
    return {
      id: `q-${index + 1}`,
      text: '',
      type: 'mcq',
      options: ['Option A', 'Option B', 'Option C', 'Option D'],
      correctAnswer: '0',
      correctOptionIndex: 0,
      explanation: '',
      points: 1,
    };
  }

  const isMcq = Array.isArray(raw.options) && raw.options.length > 0;
  let numIdx = -1;

  // Extract raw answer/correct option from potential JSON key variations
  const rawAns = raw.correctAnswer !== undefined ? raw.correctAnswer :
                 raw.correctOption !== undefined ? raw.correctOption :
                 raw.correct_option !== undefined ? raw.correct_option :
                 raw.correct_answer !== undefined ? raw.correct_answer :
                 raw.answer !== undefined ? raw.answer :
                 raw.answerIndex !== undefined ? raw.answerIndex :
                 raw.answer_index !== undefined ? raw.answer_index :
                 raw.answerIdx !== undefined ? raw.answerIdx :
                 raw.answer_idx !== undefined ? raw.answer_idx :
                 raw.correct !== undefined ? raw.correct : '';

  let finalAnswer = rawAns !== null && rawAns !== undefined ? String(rawAns).trim() : '0';

  // If MCQ question, interpret 0, 1, 2, 3 index (numeric or string) or A/B/C/D or text into 0-based index "0", "1", "2", "3"
  if (isMcq && raw.options && raw.options.length > 0) {
    numIdx = -1;
    if (typeof rawAns === 'number' && Number.isInteger(rawAns)) {
      numIdx = rawAns;
    } else if (typeof rawAns === 'string' && /^[0-9]+$/.test(rawAns.trim())) {
      numIdx = parseInt(rawAns.trim(), 10);
    } else if (typeof rawAns === 'string') {
      const lower = rawAns.trim().toLowerCase();
      if (lower === 'a' || lower === 'option a' || lower === '(a)' || lower === 'a)') numIdx = 0;
      else if (lower === 'b' || lower === 'option b' || lower === '(b)' || lower === 'b)') numIdx = 1;
      else if (lower === 'c' || lower === 'option c' || lower === '(c)' || lower === 'c)') numIdx = 2;
      else if (lower === 'd' || lower === 'option d' || lower === '(d)' || lower === 'd)') numIdx = 3;
      else {
        const found = raw.options.findIndex((o: any) => String(o).trim().toLowerCase() === lower);
        if (found >= 0) numIdx = found;
      }
    }

    if (numIdx >= 0 && numIdx < raw.options.length) {
      finalAnswer = String(numIdx);
    } else {
      finalAnswer = '0';
    }
  }

  // Preserve topic, subtopic, and qtopic!
  const rawTopic = typeof raw.topic === 'string' && raw.topic.trim() ? raw.topic.trim() : undefined;
  const rawSubtopic = typeof raw.subtopic === 'string' && raw.subtopic.trim() ? raw.subtopic.trim() : undefined;
  const rawQtopic = typeof raw.qtopic === 'string' && raw.qtopic.trim() ? raw.qtopic.trim() : (rawTopic || undefined);

  const extractedImageUrl = 
    raw.imageUrl || 
    raw.diagramUrl || 
    raw.diagram_url || 
    raw.image || 
    raw.image_url || 
    raw.diagram || 
    raw.figure || 
    raw.svg || 
    raw.paperLayout?.imageUrl || 
    raw.layout?.imageUrl || 
    undefined;

  const normalizedImageUrl = extractedImageUrl && typeof extractedImageUrl === 'string' && extractedImageUrl.trim().startsWith('<svg')
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(extractedImageUrl.trim())}`
    : (extractedImageUrl || undefined);

  const rawOptionImages = raw.optionImages || raw.option_images || raw.optionsImages;
  const normalizedOptionImages = Array.isArray(rawOptionImages)
    ? rawOptionImages.map((img: any) => {
        if (!img || typeof img !== 'string') return undefined;
        if (img.trim().startsWith('<svg')) {
          return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(img.trim())}`;
        }
        return img.trim() || undefined;
      })
    : undefined;

  const rawOptionImageWidths = raw.optionImageWidths || raw.option_image_widths;
  const normalizedOptionImageWidths = Array.isArray(rawOptionImageWidths)
    ? rawOptionImageWidths.map((w: any) => typeof w === 'number' && w > 0 ? Math.round(w) : undefined)
    : undefined;

  const rawExplImg = raw.explanationImageUrl || raw.explanation_image_url || raw.solutionImageUrl || raw.solution_image_url || raw.explanationImage;
  const normalizedExplanationImageUrl = rawExplImg && typeof rawExplImg === 'string' && rawExplImg.trim().startsWith('<svg')
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawExplImg.trim())}`
    : (rawExplImg ? String(rawExplImg).trim() : undefined);

  const rawExplWidth = typeof raw.explanationImageWidth === 'number' && raw.explanationImageWidth > 0
    ? Math.round(raw.explanationImageWidth)
    : (typeof raw.solutionImageWidth === 'number' && raw.solutionImageWidth > 0 ? Math.round(raw.solutionImageWidth) : undefined);

  const extractedImageWidth = 
    typeof raw.imageWidth === 'number' && raw.imageWidth > 0 ? raw.imageWidth : 
    (typeof raw.paperLayout?.imageWidth === 'number' && raw.paperLayout.imageWidth > 0 ? raw.paperLayout.imageWidth : 
    (typeof raw.layout?.imageWidth === 'number' && raw.layout.imageWidth > 0 ? raw.layout.imageWidth : undefined));

  const rawImageUrls = raw.imageUrls || raw.image_urls;
  const normalizedImageUrls = Array.isArray(rawImageUrls)
    ? (rawImageUrls.map((img: any) => {
        if (!img || typeof img !== 'string') return undefined;
        if (img.trim().startsWith('<svg')) {
          return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(img.trim())}`;
        }
        return img.trim() || undefined;
      }).filter(Boolean) as string[])
    : undefined;

  const rawImageWidths = raw.imageWidths || raw.image_widths;
  const normalizedImageWidths = Array.isArray(rawImageWidths)
    ? rawImageWidths.map((w: any) => typeof w === 'number' && w > 0 ? Math.round(w) : undefined)
    : undefined;

  const rawExplanationImageUrls = raw.explanationImageUrls || raw.explanation_image_urls || raw.solutionImageUrls || raw.solution_image_urls;
  const normalizedExplanationImageUrls = Array.isArray(rawExplanationImageUrls)
    ? (rawExplanationImageUrls.map((img: any) => {
        if (!img || typeof img !== 'string') return undefined;
        if (img.trim().startsWith('<svg')) {
          return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(img.trim())}`;
        }
        return img.trim() || undefined;
      }).filter(Boolean) as string[])
    : undefined;

  const rawExplanationImageWidths = raw.explanationImageWidths || raw.explanation_image_widths || raw.solutionImageWidths || raw.solution_image_widths;
  const normalizedExplanationImageWidths = Array.isArray(rawExplanationImageWidths)
    ? rawExplanationImageWidths.map((w: any) => typeof w === 'number' && w > 0 ? Math.round(w) : undefined)
    : undefined;

  const expl = raw.explanation || raw.solution || raw.rationale || '';

  const qObj: MathQuestion = {
    id: raw.id || `q-${index + 1}`,
    text: raw.text || raw.question || '',
    type: isMcq ? 'mcq' : (raw.type || 'numerical'),
    options: isMcq ? raw.options.map((o: any) => String(o)) : undefined,
    correctAnswer: finalAnswer,
    correctOptionIndex: (isMcq && numIdx >= 0 && numIdx < raw.options.length) ? numIdx : undefined,
    explanation: expl,
    solution: expl,
    points: typeof raw.points === 'number' ? raw.points : 1,
    topic: rawTopic,
    subtopic: rawSubtopic,
    qtopic: rawQtopic,
  };

  // Preserve algorithmic dynamic & static metadata across live edits
  if (raw.fixedVars && typeof raw.fixedVars === 'object' && Object.keys(raw.fixedVars).length > 0) {
    qObj.fixedVars = raw.fixedVars;
  }
  if (raw.formulaVars && typeof raw.formulaVars === 'object' && Object.keys(raw.formulaVars).length > 0) {
    qObj.formulaVars = raw.formulaVars;
  }
  if (Array.isArray(raw.constraints) && raw.constraints.length > 0) {
    qObj.constraints = raw.constraints;
  }
  if (raw.isStatic === true) {
    qObj.isStatic = true;
    qObj.isDynamic = false;
  } else if (raw.isDynamic === true || qObj.formulaVars || qObj.fixedVars) {
    qObj.isDynamic = true;
    qObj.isStatic = false;
  }

  // Only assign diagram / layout fields if present (never empty arrays or empty strings!)
  if (normalizedImageUrl) qObj.imageUrl = normalizedImageUrl;
  if (extractedImageWidth) qObj.imageWidth = extractedImageWidth;
  if (normalizedImageUrls && normalizedImageUrls.length > 0) qObj.imageUrls = normalizedImageUrls;
  if (normalizedImageWidths && normalizedImageWidths.some(Boolean)) qObj.imageWidths = normalizedImageWidths;
  if (normalizedOptionImages && normalizedOptionImages.some(Boolean)) qObj.optionImages = normalizedOptionImages;
  if (normalizedOptionImageWidths && normalizedOptionImageWidths.some(Boolean)) qObj.optionImageWidths = normalizedOptionImageWidths;
  if (normalizedExplanationImageUrl) qObj.explanationImageUrl = normalizedExplanationImageUrl;
  if (rawExplWidth) qObj.explanationImageWidth = rawExplWidth;
  if (normalizedExplanationImageUrls && normalizedExplanationImageUrls.length > 0) qObj.explanationImageUrls = normalizedExplanationImageUrls;
  if (normalizedExplanationImageWidths && normalizedExplanationImageWidths.some(Boolean)) qObj.explanationImageWidths = normalizedExplanationImageWidths;
  if (raw.hint) qObj.hint = raw.hint;
  if (raw.paperLayout || raw.layout) {
    const rawPl = raw.paperLayout || raw.layout;
    if (rawPl && typeof rawPl === 'object') {
      qObj.paperLayout = {
        ...(rawPl.optionLayout ? { optionLayout: rawPl.optionLayout } : {}),
        ...(rawPl.breakBefore ? { breakBefore: rawPl.breakBefore } : {}),
        ...(rawPl.keepTogether !== undefined ? { keepTogether: Boolean(rawPl.keepTogether) } : {}),
        ...(typeof rawPl.imageWidth === 'number' && rawPl.imageWidth > 0 ? { imageWidth: Math.round(rawPl.imageWidth) } : {}),
        ...(Array.isArray(rawPl.imageWidths) ? { imageWidths: rawPl.imageWidths } : {}),
        ...(typeof rawPl.imageUrl === 'string' && rawPl.imageUrl.trim() ? { imageUrl: rawPl.imageUrl.trim() } : {}),
      };
    }
  }

  if (raw._hasSyntaxError) {
    (qObj as any)._hasSyntaxError = true;
    (qObj as any)._errorMessage = raw._errorMessage;
  }

  return qObj;
}

const DEFAULT_BLANK_QUESTION: MathQuestion = SAMPLE_DYNAMIC_TEST_QUESTIONS[0];

const DEFAULT_QUESTIONS: MathQuestion[] = SAMPLE_DYNAMIC_TEST_QUESTIONS;

const SAMPLE_TEST_JSON = SAMPLE_DYNAMIC_TEST_TEMPLATE;

const DEFAULT_TEST_TEMPLATE = SAMPLE_DYNAMIC_TEST_TEMPLATE;

export const TestEditor: React.FC<TestEditorProps> = ({
  initialTest,
  initialOpenAiPrompt = false,
  allTests = [],
  currentUser,
  onSaveTest,
  onDeleteTest,
  onCancel,
  onExportJson,
  onImportTests,
  onOpenCustomPanel,
  onUnloadTest,
  onStartTest,
}) => {
  // Test Metadata
  const [editingTestId, setEditingTestId] = useState<string | null>(initialTest?.id || null);
  const [title, setTitle] = useState<string>(initialTest?.title || (SAMPLE_DYNAMIC_TEST_TEMPLATE.title as string) || 'Sample Mathematics Assessment');
  const [description, setDescription] = useState<string>(
    initialTest?.description ?? (SAMPLE_DYNAMIC_TEST_TEMPLATE.description as string) ?? ''
  );

  const initialTopicStr = (initialTest?.topic as string) || (SAMPLE_DYNAMIC_TEST_TEMPLATE.topic as string) || 'Statics, Dynamics & Conic Sections';
  const isInitialCustom = !DEFAULT_TOPICS.some((dt) => dt.toLowerCase() === initialTopicStr.toLowerCase());

  const [topic, setTopic] = useState<string>(initialTopicStr);
  const [isCustomTopicActive, setIsCustomTopicActive] = useState<boolean>(isInitialCustom);
  const [customTopicInput, setCustomTopicInput] = useState<string>(isInitialCustom ? initialTopicStr : '');

  // Saved and dynamically loaded custom topics
  const [savedCustomTopics, setSavedCustomTopics] = useState<string[]>(() => getSavedCustomTopics());
  const [copiedShareTestId, setCopiedShareTestId] = useState<string | null>(null);

  const handleShareTest = useCallback(async (testToShare: MathTest) => {
    try {
      let hydratedTest = testToShare;
      if (!Array.isArray(hydratedTest.questions) || hydratedTest.questions.length === 0) {
        const targetUid = currentUser?.uid || getCachedAuthUser()?.uid || null;
        const loaded = await loadFullTestOnDemand(
          testToShare.id,
          allTests,
          targetUid,
          (testToShare as any).batchId || null,
          (testToShare as any).catalogChunkId || (testToShare as any).chunkId || null
        );
        if (loaded && Array.isArray(loaded.questions) && loaded.questions.length > 0) {
          hydratedTest = loaded;
        }
      }
      const shareUrl = encodeTestToShareUrl(hydratedTest);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(shareUrl);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = shareUrl;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setCopiedShareTestId(testToShare.id);
      setTimeout(() => setCopiedShareTestId(null), 2500);
    } catch (err) {
      console.warn('Failed to generate share link:', err);
    }
  }, [allTests, currentUser]);

  useEffect(() => {
    const handleUpdate = () => {
      setSavedCustomTopics(getSavedCustomTopics());
    };
    window.addEventListener('custom-topics-updated', handleUpdate);
    return () => window.removeEventListener('custom-topics-updated', handleUpdate);
  }, []);

  const customTopicsList = useMemo(() => {
    const set = new Set<string>(savedCustomTopics);
    if (allTests) {
      allTests.forEach((t) => {
        if (t.topic && typeof t.topic === 'string') {
          const trimmed = t.topic.trim();
          const isDef = DEFAULT_TOPICS.some((dt) => dt.toLowerCase() === trimmed.toLowerCase());
          if (!isDef && trimmed) {
            set.add(trimmed);
          }
        }
      });
    }
    return Array.from(set);
  }, [savedCustomTopics, allTests]);

  const allAvailableTopicsList = useMemo(() => {
    return getAllAvailableTopics(allTests);
  }, [allTests, savedCustomTopics]);

  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number>(initialTest?.timeLimitMinutes ?? 15);
  const [passingScorePercentage, setPassingScorePercentage] = useState<number>(
    initialTest?.passingScorePercentage ?? 60
  );

  // Questions List
  const [questions, setQuestions] = useState<MathQuestion[]>(
    initialTest?.questions && initialTest.questions.length > 0
      ? initialTest.questions
      : DEFAULT_QUESTIONS
  );

  // Current Question Index for Preview
  const [currentQIndex, setCurrentQIndex] = useState<number>(0);

  // Layout View Modes (Default to Split for Desktop)
  const [layoutMode, setLayoutMode] = useState<'split' | 'editor' | 'canvas'>('split');
  const [mobileTab, setMobileTab] = useState<'editor' | 'canvas'>('canvas');

  // TestCodeEditor<TXT> background theme: defaults to app theme, persists manual toggle in Encrypted Vault
  const [codeEditorTheme, setCodeEditorTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = secureStorage.getItem('test_code_editor_theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
      ? 'dark'
      : 'light';
  });

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      try {
        const saved = secureStorage.getItem('test_code_editor_theme');
        if (saved === 'light' || saved === 'dark') return;
      } catch {}
      setCodeEditorTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const handleToggleCodeEditorTheme = () => {
    setCodeEditorTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        secureStorage.setItem('test_code_editor_theme', next);
      } catch {}
      return next;
    });
  };
  
  // Card Mode inside Canvas: 'paper' (A4 Paper Studio) | 'rendered' (Card View) | 'code' (JSON Code)
  const [cardMode, setSetCardMode] = useState<'paper' | 'rendered' | 'code'>('rendered');
  const cardModeRef = useRef<'paper' | 'rendered' | 'code'>('rendered');
  const setCardMode = (mode: 'paper' | 'rendered' | 'code') => {
    cardModeRef.current = mode;
    setSetCardMode(mode);
  };

  // Paper mode settings states (rendered at root Right Column level to avoid scroll-bar clipping)
  const [layoutDensity, setLayoutDensity] = useState<'tight' | 'balanced' | 'relaxed'>('balanced');
  const [showBadges, setShowBadges] = useState<boolean>(true);
  const [isDockExpanded, setIsDockExpanded] = useState<boolean>(false);

  // Save Confirmation Modal State
  const [isSaveConfirmModalOpen, setIsSaveConfirmModalOpen] = useState<boolean>(false);
  const [forceNewPaperVersion, setForceNewPaperVersion] = useState<boolean>(false);
  const [isRevisePanelOpen, setIsRevisePanelOpen] = useState<boolean>(false);
  const [reviseShowAllQuestions, setReviseShowAllQuestions] = useState<boolean>(false);
  const [reviseDiffs, setReviseDiffs] = useState<QuestionRevisionDiff[]>([]);
  const [reviseConfigs, setReviseConfigs] = useState<
    Record<string, { graceMode: 'none' | 'all' | 'attempted'; isDropped: boolean; keepSnapshot: boolean }>
  >({});
  const [selectedReviseBatchIds, setSelectedReviseBatchIds] = useState<string[]>([]);
  const preSaveSnapshotRef = useRef<{
    testId: string;
    questions: MathQuestion[];
    paperRevision: number;
    revisionNumber: number;
  } | null>(null);

  const lmsCtx = useApp();
  const linkedPublishedBatches = useMemo(() => {
    if (!editingTestId) return [] as Array<{ id: string; title: string }>;
    const sourceId = getSourceTestId(initialTest || { id: editingTestId });
    const batchMap = new Map<string, string>();
    const allBatches = [...(lmsCtx?.batches || [])];
    try {
      const rawB = secureStorage.getItem('elevatelabs_batches_v2');
      if (rawB) {
        const parsedB = JSON.parse(rawB);
        if (Array.isArray(parsedB)) {
          parsedB.forEach((b: any) => {
            if (b?.id && !allBatches.some((x) => x.id === b.id)) allBatches.push(b);
          });
        }
      }
    } catch {}
    const titleById = new Map<string, string>(allBatches.map((b) => [b.id, b.title || b.id]));

    const matchesTest = (bt: any) => {
      if (!bt || !bt.batchId) return false;
      const bId = String(bt.batchId);
      const scopedId = getBatchScopedTestId(bId, sourceId);
      return (
        bt.originalTestId === sourceId ||
        bt.testId === sourceId ||
        bt.id === sourceId ||
        bt.testId === scopedId ||
        bt.id === scopedId ||
        bt.testId === editingTestId ||
        bt.id === editingTestId
      );
    };

    (lmsCtx?.batchTests || []).forEach((bt: any) => {
      if (matchesTest(bt)) {
        batchMap.set(String(bt.batchId), titleById.get(String(bt.batchId)) || String(bt.batchId));
      }
    });
    (lmsCtx?.chapters || []).forEach((ch: any) => {
      if (ch?.batchId && Array.isArray(ch.testIds)) {
        const scopedId = getBatchScopedTestId(String(ch.batchId), sourceId);
        if (ch.testIds.includes(sourceId) || ch.testIds.includes(scopedId) || ch.testIds.includes(editingTestId)) {
          batchMap.set(String(ch.batchId), titleById.get(String(ch.batchId)) || String(ch.batchId));
        }
      }
    });
    try {
      const rawBt = secureStorage.getItem('elevatelabs_batch_tests_v2');
      if (rawBt) {
        const parsedBt = JSON.parse(rawBt);
        if (Array.isArray(parsedBt)) {
          parsedBt.forEach((bt: any) => {
            if (matchesTest(bt)) {
              batchMap.set(String(bt.batchId), titleById.get(String(bt.batchId)) || String(bt.batchId));
            }
          });
        }
      }
    } catch {}

    return Array.from(batchMap.entries()).map(([id, title]) => ({ id, title }));
  }, [editingTestId, initialTest, lmsCtx?.batches, lmsCtx?.batchTests, lmsCtx?.chapters]);
  const [diagramModalTarget, setDiagramModalTarget] = useState<{
    isOpen: boolean;
    targetType: 'question' | 'option' | 'explanation';
    optionIndex?: number;
    index?: number;
    isAdd?: boolean;
  }>({
    isOpen: false,
    targetType: 'question',
  });

  // Test Code Text State (.txt sequential format)
  // Defer synchronous serialization for large tests (>15 questions) so Studio shell paints in <16ms
  const shouldDeferInitialFormat = Boolean(initialTest?.questions && initialTest.questions.length > 15);
  const [jsonText, setJsonText] = useState<string>(() => {
    if (shouldDeferInitialFormat) return '';
    const rawQuestions = initialTest?.questions && initialTest.questions.length > 0 ? initialTest.questions : DEFAULT_QUESTIONS;
    const initialTime = initialTest?.time ?? initialTest?.timeLimitMinutes ?? 15;
    const initialTitle = initialTest?.title || 'Untitled Assessment';
    const initialTopic = (initialTest?.topic as MathTopic) || 'General Mathematics';
    return formatTestToText({
      title: initialTitle,
      topic: initialTopic,
      timeLimitMinutes: initialTime,
      questions: rawQuestions,
    });
  });

  useEffect(() => {
    if (!shouldDeferInitialFormat) return;
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      setTimeout(() => {
        if (cancelled) return;
        const rawQuestions = initialTest?.questions && initialTest.questions.length > 0 ? initialTest.questions : DEFAULT_QUESTIONS;
        const initialTime = initialTest?.time ?? initialTest?.timeLimitMinutes ?? 15;
        const initialTitle = initialTest?.title || 'Untitled Assessment';
        const initialTopic = (initialTest?.topic as MathTopic) || 'General Mathematics';
        const formatted = formatTestToText({
          title: initialTitle,
          topic: initialTopic,
          timeLimitMinutes: initialTime,
          questions: rawQuestions,
        });
        if (!cancelled) {
          setJsonText(formatted);
        }
      }, 0);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [shouldDeferInitialFormat, initialTest]);

  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copiedQuestionCode, setCopiedQuestionCode] = useState<boolean>(false);

  // Undo & Redo History State (stores full Text Code and Code Draft snapshots)
  interface HistorySnapshot {
    jsonText: string;
    questionCodeDraft: string;
    currentQIndex: number;
    description?: string;
  }

  const initialSnapshot: HistorySnapshot = useMemo(() => {
    const rawQuestions = initialTest?.questions && initialTest.questions.length > 0 ? initialTest.questions : DEFAULT_QUESTIONS;
    const initialTime = initialTest?.time ?? initialTest?.timeLimitMinutes ?? 15;
    const initialTitle = initialTest?.title || 'Untitled Assessment';
    const initialTopic = (initialTest?.topic as MathTopic) || 'General Mathematics';
    const initialText = formatTestToText({
      title: initialTitle,
      topic: initialTopic,
      timeLimitMinutes: initialTime,
      questions: rawQuestions,
    });
    const firstQ = rawQuestions[0];
    return {
      jsonText: initialText,
      questionCodeDraft: firstQ ? formatQuestionToText(firstQ, 0) : '',
      currentQIndex: 0,
    };
  }, [initialTest]);

  // Synchronous, non-stale History Manager
  const historyRef = useRef<{ stack: HistorySnapshot[]; index: number }>({
    stack: [initialSnapshot],
    index: 0,
  });
  const [historyVersion, setHistoryVersion] = useState<number>(0);

  const historyIndex = historyRef.current.index;
  const historyStack = historyRef.current.stack;
  const canUndo = historyRef.current.index > 0;
  const canRedo = historyRef.current.index < historyRef.current.stack.length - 1;

  // Textarea and Backdrop references for Find and Scroll synchronization
  const jsonTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const jsonBackdropRef = useRef<HTMLDivElement | null>(null);
  const codeDraftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const codeBackdropRef = useRef<HTMLDivElement | null>(null);

  // Find in JSON Schema Editor state
  const [isJsonFindOpen, setIsJsonFindOpen] = useState<boolean>(false);
  const [jsonFindQuery, setJsonFindQuery] = useState<string>('');
  const [jsonFindMatches, setJsonFindMatches] = useState<number[]>([]);
  const [jsonFindCurrentIdx, setJsonFindCurrentIdx] = useState<number>(0);

  // Find in Code Review Editor state
  const [isCodeFindOpen, setIsCodeFindOpen] = useState<boolean>(false);
  const [codeFindQuery, setCodeFindQuery] = useState<string>('');
  const [codeFindMatches, setCodeFindMatches] = useState<number[]>([]);
  const [codeFindCurrentIdx, setCodeFindCurrentIdx] = useState<number>(0);

  // History Drawer Search & Filter state
  const [historySearchQuery, setHistorySearchQuery] = useState<string>('');
  const [isHistorySearchOpen, setIsHistorySearchOpen] = useState<boolean>(false);
  const historySearchInputRef = useRef<HTMLInputElement | null>(null);
  const [historyTopicFilter, setHistoryTopicFilter] = useState<string>('all');
  const [historySortBy, setHistorySortBy] = useState<'recent' | 'title' | 'questions'>('recent');
  const [isHistoryTopicDropdownOpen, setIsHistoryTopicDropdownOpen] = useState<boolean>(false);
  const historyTopicDropdownRef = useRef<HTMLDivElement | null>(null);

  // View Layout & Responsiveness
  const [isDesktop, setIsDesktop] = useState<boolean>(() => 
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    }
  }, []);

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(window.innerWidth >= 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Split view resizer state
  const [leftWidthPercent, setLeftWidthPercent] = useState<number>(50);
  const [isResizingActive, setIsResizingActive] = useState<boolean>(false);
  const isResizing = useRef<boolean>(false);

  // Zoom Level
  const [zoomProportion, setZoomProportion] = useState<number>(100);

  // Menu Dropdown states
  const [isActionsMenuOpen, setIsActionsMenuOpen] = useState<boolean>(false);
  const [isJumpMenuOpen, setIsJumpMenuOpen] = useState<boolean>(false);
  const [isTitleSettingsMenuOpen, setIsTitleSettingsMenuOpen] = useState<boolean>(false);

  const actionsMenuRef = useRef<HTMLDivElement | null>(null);
  const jumpMenuRef = useRef<HTMLDivElement | null>(null);
  const titleSettingsMenuRef = useRef<HTMLDivElement | null>(null);

  // Modals & Drawers
  const [isTestSettingsModalOpen, setIsTestSettingsModalOpen] = useState<boolean>(false);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState<boolean>(false);
  const [loadingHistoryTestId, setLoadingHistoryTestId] = useState<string | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [questionCodeDraft, setQuestionCodeDraft] = useState<string>(() => {
    const firstQ = initialTest?.questions?.[0] || DEFAULT_QUESTIONS[0];
    return firstQ ? formatQuestionToText(firstQ, 0) : '';
  });
  const [importJsonText, setImportJsonText] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [testToDeleteId, setTestToDeleteId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string>('');
  const [isJsonPastedNotice, setIsJsonPastedNotice] = useState<boolean>(false);
  const [copiedJsonSchema, setCopiedJsonSchema] = useState<boolean>(false);
  const [isQuestionCodePastedNotice, setIsQuestionCodePastedNotice] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingImport, setIsDraggingImport] = useState<boolean>(false);

  const handleImportDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingImport) setIsDraggingImport(true);
  };

  const handleImportDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingImport(false);
  };

  const handleImportDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingImport(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      const fileName = file.name.toLowerCase();
      const isValidExt = fileName.endsWith('.txt') || fileName.endsWith('.json');
      const isValidType = file.type === 'application/json' || file.type.startsWith('text/') || file.type === '';
      if (!isValidExt && !isValidType) {
        setErrorMessage('Please drop a valid .txt or .json test file.');
        setTimeout(() => setErrorMessage(''), 3000);
        return;
      }
      handleFileUpload(file);
    }
  };

  // AI Prompt Bar State for Test Creator Studio
  const [isAiPromptOpen, setIsAiPromptOpen] = useState<boolean>(() => Boolean(initialOpenAiPrompt));
  const [aiPromptText, setAiPromptText] = useState<string>('');
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);
  const [aiScope, setAiScope] = useState<'all' | 'current'>('all');
  const [aiNotice, setAiNotice] = useState<string>('');
  const aiPromptInputRef = useRef<HTMLInputElement | null>(null);

  // Copyable AI Agent Workspace Prompt Dialog State
  const [isPromptDialogOpen, setIsPromptDialogOpen] = useState<boolean>(false);
  const [promptVariant, setPromptVariant] = useState<AiPromptVariant>('both');
  const [promptTopicOverride, setPromptTopicOverride] = useState<string>('');
  const [copiedMasterPrompt, setCopiedMasterPrompt] = useState<boolean>(false);

  useEffect(() => {
    if (initialOpenAiPrompt) {
      setIsAiPromptOpen(true);
      setTimeout(() => {
        aiPromptInputRef.current?.focus();
      }, 200);
    }
  }, [initialOpenAiPrompt]);

  // Lock body scroll on modals
  useScrollLock(
    isTestSettingsModalOpen || 
    isHistoryDrawerOpen || 
    isImportModalOpen || 
    isPromptDialogOpen ||
    isSaveConfirmModalOpen ||
    diagramModalTarget.isOpen ||
    !!testToDeleteId
  );

  // System gesture & back button integration for Editor modals and menus
  useBackHandler({
    isOpen: diagramModalTarget.isOpen,
    onBack: () => setDiagramModalTarget((prev) => ({ ...prev, isOpen: false })),
    priority: 55,
    id: 'editor_diagram_picker_modal',
  });

  useBackHandler({
    isOpen: isSaveConfirmModalOpen,
    onBack: () => setIsSaveConfirmModalOpen(false),
    priority: 50,
    id: 'editor_save_modal',
  });

  useBackHandler({
    isOpen: !!testToDeleteId,
    onBack: () => setTestToDeleteId(null),
    priority: 50,
    id: 'editor_delete_modal',
  });

  useBackHandler({
    isOpen: isImportModalOpen,
    onBack: () => setIsImportModalOpen(false),
    priority: 40,
    id: 'editor_import_modal',
  });

  useBackHandler({
    isOpen: isTestSettingsModalOpen,
    onBack: () => setIsTestSettingsModalOpen(false),
    priority: 35,
    id: 'editor_settings_modal',
  });

  useBackHandler({
    isOpen: isHistoryDrawerOpen,
    onBack: () => setIsHistoryDrawerOpen(false),
    priority: 35,
    id: 'editor_history_drawer',
  });

  // Synchronize status bar theme-color & native icon polarity across Test Creator Studio,
  // Test History, and Full-Page AI Prompt Dialog in both Light & Dark modes
  useEffect(() => {
    const applyStatusBar = () => {
      try {
        const isDark = document.documentElement.classList.contains('dark');
        const targetHeaderColor = isPromptDialogOpen
          ? (isDark ? '#0b0c10' : '#ffffff')
          : (isDark ? '#0b0c10' : '#ffffff');
        setAppThemeColor(targetHeaderColor);
        syncNativeStatusBarTheme(isDark);
      } catch {
        // Ignore in non-browser environments
      }
    };

    applyStatusBar();

    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => applyStatusBar());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      observer.disconnect();
    };
  }, [isHistoryDrawerOpen, isPromptDialogOpen]);

  useBackHandler({
    isOpen: isJsonFindOpen,
    onBack: () => setIsJsonFindOpen(false),
    priority: 30,
    id: 'editor_json_find',
  });

  useBackHandler({
    isOpen: isCodeFindOpen,
    onBack: () => setIsCodeFindOpen(false),
    priority: 30,
    id: 'editor_code_find',
  });

  useBackHandler({
    isOpen: isPromptDialogOpen,
    onBack: () => setIsPromptDialogOpen(false),
    priority: 35,
    id: 'editor_ai_prompt_dialog',
  });

  // Base editor back gesture: If no modal or drawer is open, pressing back invokes onCancel
  useBackHandler({
    isOpen: true,
    onBack: () => onCancel(),
    priority: 5,
    id: 'editor_base_back',
  });

  // Close menus on outside click or Escape key
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(target)) {
        setIsActionsMenuOpen(false);
      }
      if (jumpMenuRef.current && !jumpMenuRef.current.contains(target)) {
        setIsJumpMenuOpen(false);
      }
      if (titleSettingsMenuRef.current && !titleSettingsMenuRef.current.contains(target)) {
        setIsTitleSettingsMenuOpen(false);
      }
      if (historyTopicDropdownRef.current && !historyTopicDropdownRef.current.contains(target)) {
        setIsHistoryTopicDropdownOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsActionsMenuOpen(false);
        setIsJumpMenuOpen(false);
        setIsTitleSettingsMenuOpen(false);
        setIsHistoryTopicDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const currentQuestion: MathQuestion = questions[currentQIndex] || {
    id: 'q-empty',
    text: 'No question data available in schema.',
    type: 'mcq',
    options: ['Option A', 'Option B'],
    correctAnswer: 'Option A',
    explanation: 'Provide a question in the JSON schema.',
    points: 1,
  };
  const previewQuestion: MathQuestion = interpolateQuestionWithFixedVars(currentQuestion);
  const previewDiagnostics = useMemo(
    () => validateQuestionEngineCompatibility(currentQuestion, previewQuestion),
    [currentQuestion, previewQuestion]
  );

  const generatedMasterPrompt = useMemo(
    () => buildCanonicalAiAuthoringPrompt('txt', promptVariant, promptTopicOverride || topic),
    [promptVariant, promptTopicOverride, topic]
  );

  const handleCopyCanonicalAiPrompt = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(generatedMasterPrompt);
      setCopiedMasterPrompt(true);
      setSaveSuccessNotice('Copied Elevate Math Engine AI Prompt to clipboard.');
      setTimeout(() => {
        setCopiedMasterPrompt(false);
        setSaveSuccessNotice('');
      }, 2500);
    } catch {
      setErrorMessage('Failed to copy AI prompt to clipboard.');
      setTimeout(() => setErrorMessage(''), 3000);
    }
  }, [generatedMasterPrompt]);

  // Synchronous references to avoid stale closures in history operations
  const currentQIndexRef = useRef(currentQIndex);
  currentQIndexRef.current = currentQIndex;

  const questionCodeDraftRef = useRef(questionCodeDraft);
  questionCodeDraftRef.current = questionCodeDraft;
  const lastHistoryPushTimeRef = useRef<number>(0);
  const pendingHistoryFlushRef = useRef<(() => void) | null>(null);

  // Robust history push that tracks both JSON schema and Live Preview code draft
  const pushHistory = useCallback((newText: string, newDraft?: string, qIdx?: number, desc?: string) => {
    pendingHistoryFlushRef.current = null;
    lastHistoryPushTimeRef.current = Date.now();
    const cur = historyRef.current;
    const targetQIdx = typeof qIdx === 'number' ? qIdx : currentQIndexRef.current;
    const targetDraft = newDraft !== undefined ? newDraft : questionCodeDraftRef.current;
    const currentSnap = cur.stack[cur.index];

    if (
      currentSnap &&
      currentSnap.jsonText === newText &&
      currentSnap.questionCodeDraft === targetDraft &&
      currentSnap.currentQIndex === targetQIdx
    ) {
      return;
    }

    const nextStack = cur.stack.slice(0, cur.index + 1);
    nextStack.push({
      jsonText: newText,
      questionCodeDraft: targetDraft,
      currentQIndex: targetQIdx,
      description: desc,
    });

    if (nextStack.length > 500) {
      nextStack.shift();
    }

    historyRef.current = {
      stack: nextStack,
      index: nextStack.length - 1,
    };
    setHistoryVersion((v) => v + 1);
  }, []);

  const currentPaperTest: MathTest = useMemo(() => ({
    id: editingTestId || 'paper-preview',
    title: title || 'Mathematics Assessment',
    topic: (topic as MathTopic) || 'Matrices and Determinants',
    timeLimitMinutes: timeLimitMinutes,
    time: timeLimitMinutes,
    totalMarks: questions.reduce((acc, q) => acc + (q.points || 1), 0),
    questions: questions,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }), [editingTestId, title, topic, timeLimitMinutes, questions]);

  const handleUpdateQuestionLayout = useCallback((qIndex: number, newLayout: QuestionPaperLayout) => {
    setQuestions((prevQs) => {
      const nextQs = [...prevQs];
      if (nextQs[qIndex]) {
        nextQs[qIndex] = {
          ...nextQs[qIndex],
          paperLayout: newLayout,
          imageWidth: 'imageWidth' in newLayout ? newLayout.imageWidth : nextQs[qIndex].imageWidth,
          imageWidths: 'imageWidths' in newLayout ? newLayout.imageWidths : nextQs[qIndex].imageWidths,
          imageUrl: newLayout.imageUrl || nextQs[qIndex].imageUrl,
        };
      }
      const newTxt = formatTestToText({
        title,
        topic,
        timeLimitMinutes,
        questions: nextQs,
      });
      setJsonText(newTxt);
      if (qIndex === currentQIndex && nextQs[qIndex]) {
        setQuestionCodeDraft(formatQuestionToText(nextQs[qIndex], qIndex));
      }
      pushHistory(newTxt, undefined, qIndex);
      return nextQs;
    });
  }, [title, topic, timeLimitMinutes, pushHistory, currentQIndex]);

  const handleResetAllLayouts = useCallback(() => {
    setQuestions((prevQs) => {
      const nextQs = prevQs.map((q) => {
        const { paperLayout, ...rest } = q;
        return rest;
      });
      const newTxt = formatTestToText({
        title,
        topic,
        timeLimitMinutes,
        questions: nextQs,
      });
      setJsonText(newTxt);
      pushHistory(newTxt, undefined, currentQIndex);
      return nextQs;
    });
  }, [title, topic, timeLimitMinutes, currentQIndex, pushHistory]);

  const handlePrintA4 = useCallback(async () => {
    try {
      const cleanTitle = (title || 'Question_Paper').replace(/[^a-zA-Z0-9_-]/g, '_');
      await triggerSystemPrint(
        'question-paper-printable-root',
        `${cleanTitle}_Question_Paper_A4`,
        210,
        297
      );
    } catch (err) {
      console.error('System print error:', err);
    }
  }, [title]);

  const applySnapshot = useCallback((snapshot: HistorySnapshot) => {
    setJsonText(snapshot.jsonText);
    if (snapshot.questionCodeDraft !== undefined) {
      setQuestionCodeDraft(snapshot.questionCodeDraft);
    }
    if (typeof snapshot.currentQIndex === 'number') {
      setCurrentQIndex(snapshot.currentQIndex);
    }

    try {
      if (!snapshot.jsonText || !snapshot.jsonText.trim()) {
        setJsonError('Input is empty.');
        return;
      }
      const parsed: any = isJsonFormat(snapshot.jsonText)
        ? JSON.parse(snapshot.jsonText)
        : parseTestFromText(snapshot.jsonText, (topic || 'General Mathematics').trim());
      if (parsed && typeof parsed === 'object') {
        if (parsed.title) setTitle(parsed.title);
        if (parsed.description) setDescription(parsed.description);
        if (parsed.topic) {
          const topicStr = String(parsed.topic).trim();
          setTopic(topicStr);
          const isDef = DEFAULT_TOPICS.some((dt) => dt.toLowerCase() === topicStr.toLowerCase());
          if (!isDef && topicStr) {
            setIsCustomTopicActive(true);
            setCustomTopicInput(topicStr);
          } else {
            setIsCustomTopicActive(false);
            setCustomTopicInput('');
          }
        }
        const parsedTime = typeof parsed.time === 'number' ? parsed.time : (typeof parsed.timeLimitMinutes === 'number' ? parsed.timeLimitMinutes : undefined);
        if (typeof parsedTime === 'number') setTimeLimitMinutes(parsedTime);
        if (typeof parsed.passingScorePercentage === 'number') setPassingScorePercentage(parsed.passingScorePercentage);
        if (Array.isArray(parsed.questions)) {
          setQuestions(parsed.questions.map((q: any, idx: number) => normalizeQuestion(q, idx)));
        }
      }
      setJsonError(null);
    } catch (err: any) {
      setJsonError(err.message || 'Invalid syntax');
    }
  }, [topic]);

  const parseAndSyncState = useCallback((text: string, recordHistory = true): boolean => {
    try {
      if (!text || !text.trim()) {
        throw new Error('Input is empty.');
      }
      let parsed: any;
      let parseResultErrors: any[] = [];
      if (isJsonFormat(text)) {
        const parseResult = parseAssessmentJsonFaultTolerant(text);
        parsed = parseResult.test;
        parseResultErrors = parseResult.errors;
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('JSON root must be an object.');
        }
      } else {
        parsed = parseTestFromText(text, (topic || 'General Mathematics').trim());
      }
      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        throw new Error('No questions found in test code.');
      }

      if (parsed.title) setTitle(parsed.title);
      if (parsed.description) setDescription(parsed.description);
      if (parsed.topic) {
        const topicStr = String(parsed.topic).trim();
        setTopic(topicStr);
        const isDef = DEFAULT_TOPICS.some((dt) => dt.toLowerCase() === topicStr.toLowerCase());
        if (!isDef && topicStr) {
          setIsCustomTopicActive(true);
          setCustomTopicInput(topicStr);
        } else {
          setIsCustomTopicActive(false);
          setCustomTopicInput('');
        }
      }
      const parsedTime = typeof parsed.time === 'number' ? parsed.time : (typeof parsed.timeLimitMinutes === 'number' ? parsed.timeLimitMinutes : undefined);
      if (typeof parsedTime === 'number') setTimeLimitMinutes(parsedTime);
      if (typeof parsed.passingScorePercentage === 'number') setPassingScorePercentage(parsed.passingScorePercentage);
      
      const normalizedQs = parsed.questions.map((q: any, idx: number) => normalizeQuestion(q, idx));
      setQuestions(normalizedQs);
      if (parseResultErrors.length > 0) {
        setJsonError(parseResultErrors.map(e => e.message).join(' | '));
      } else {
        setJsonError(null);
      }

      let targetIdx = currentQIndex >= normalizedQs.length ? Math.max(0, normalizedQs.length - 1) : currentQIndex;
      if (parseResultErrors.length > 0) {
        const firstErrIdx = parseResultErrors[0].questionNumber - 1;
        if (firstErrIdx >= 0 && firstErrIdx < normalizedQs.length) {
          targetIdx = firstErrIdx;
        }
      }
      setCurrentQIndex(targetIdx);

      let nextDraft = questionCodeDraft;
      if (normalizedQs[targetIdx]) {
        nextDraft = formatQuestionToText(normalizedQs[targetIdx], targetIdx);
        setQuestionCodeDraft(nextDraft);
      }

      if (recordHistory) {
        pushHistory(text, nextDraft, targetIdx);
      }
      return true;
    } catch (err: any) {
      setJsonError(err.message || 'Invalid JSON syntax');
      return false;
    }
  }, [currentQIndex, pushHistory, questionCodeDraft]);

  const handleUndo = useCallback(() => {
    if (pendingHistoryFlushRef.current) {
      pendingHistoryFlushRef.current();
    }
    const cur = historyRef.current;
    if (cur.index <= 0) return;

    const targetIndex = cur.index - 1;
    const targetSnapshot = cur.stack[targetIndex];
    if (!targetSnapshot) return;

    historyRef.current = {
      ...cur,
      index: targetIndex,
    };
    setHistoryVersion((v) => v + 1);

    applySnapshot(targetSnapshot);
    setAiNotice('Undone modifications.');
  }, [applySnapshot]);

  const handleRedo = useCallback(() => {
    if (pendingHistoryFlushRef.current) {
      pendingHistoryFlushRef.current();
    }
    const cur = historyRef.current;
    if (cur.index >= cur.stack.length - 1) return;

    const targetIndex = cur.index + 1;
    const targetSnapshot = cur.stack[targetIndex];
    if (!targetSnapshot) return;

    historyRef.current = {
      ...cur,
      index: targetIndex,
    };
    setHistoryVersion((v) => v + 1);

    applySnapshot(targetSnapshot);
    setAiNotice('Redone modifications.');
  }, [applySnapshot]);

  // Global Keyboard Shortcuts (Ctrl+Z / Cmd+Z for Undo, Ctrl+Y / Cmd+Shift+Z for Redo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isZ = e.key === 'z' || e.key === 'Z';
      const isY = e.key === 'y' || e.key === 'Y';
      const isMetaOrCtrl = e.metaKey || e.ctrlKey;

      if (isMetaOrCtrl && isZ) {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (isMetaOrCtrl && isY) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo]);

  // AI Prompt Execution in Test Creator Studio
  const handleRunAiPrompt = async (promptToRun?: string) => {
    const effectivePrompt = (promptToRun || aiPromptText).trim();
    if (!effectivePrompt || isAiLoading) return;

    setIsAiLoading(true);
    setAiNotice('');
    setErrorMessage('');

    try {
      const currentTestObject: MathTest = {
        id: initialTest?.id || `test_${Date.now()}`,
        title,
        description,
        topic,
        difficulty: (initialTest?.difficulty as any) || 'Medium',
        timeLimitMinutes,
        passingScorePercentage,
        questions,
        createdAt: initialTest?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      let res: Response | null = null;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 45000);
        res = await fetch('/api/ai-edit-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            test: currentTestObject,
            prompt: effectivePrompt,
            targetScope: aiScope,
            questionIndex: currentQIndex,
          }),
        });
        clearTimeout(timeoutId);
      } catch (fetchErr) {
        console.log('Network fetch fallback triggered for AI Edit Test:', fetchErr);
      }

      let data: any = null;
      if (res && res.ok) {
        try {
          data = await res.json();
        } catch (e) {
          console.warn('Failed to parse AI edit response JSON:', e);
        }
      }

      if (data && data.test) {
        const newTxtStr = formatTestToText(data.test);
        setJsonText(newTxtStr);
        parseAndSyncState(newTxtStr, true);
        setAiPromptText('');
        const summary = data.changeSummary || 'Assessment updated successfully with Gemini AI.';
        setAiNotice(summary);
        setSaveSuccessNotice(summary);
      } else {
        // Resilient client-side fallback transformation if network or model fails
        const modifiedTest = JSON.parse(JSON.stringify(currentTestObject));
        const rawPrompt = (effectivePrompt || '').trim();
        const lowerP = rawPrompt.toLowerCase();
        let summary = "Applied requested modifications to assessment.";

        if (lowerP.includes("title") || lowerP.includes("rename")) {
          const newTitle = rawPrompt.replace(/change title to|set title to|rename to|title/gi, '').trim();
          if (newTitle) {
            modifiedTest.title = newTitle;
            summary = `Updated title to "${newTitle}".`;
          }
        }

        if (lowerP.includes("hard") || lowerP.includes("difficult") || lowerP.includes("advance")) {
          modifiedTest.difficulty = "Hard";
          summary = "Updated assessment difficulty level to Hard.";
        } else if (lowerP.includes("easy") || lowerP.includes("beginner")) {
          modifiedTest.difficulty = "Easy";
          summary = "Updated assessment difficulty level to Easy.";
        }

        if (lowerP.includes("explain") || lowerP.includes("explanation") || lowerP.includes("step")) {
          modifiedTest.questions = modifiedTest.questions.map((q: any) => ({
            ...q,
            explanation: q.explanation && q.explanation.length > 20 
              ? q.explanation 
              : `Step 1: Analyze problem statement. Step 2: Apply core theorem for ${modifiedTest.topic || 'Mathematics'}. Step 3: Verified correct answer: $${q.correctAnswer || 'Answer'}$.`
          }));
          summary = "Added step-by-step mathematical explanations to questions.";
        }

        // Deleting question
        if (lowerP.includes("delete") || lowerP.includes("remove")) {
          const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
          if (qMatch) {
            const qIdx = parseInt(qMatch[1], 10) - 1;
            if (modifiedTest.questions && modifiedTest.questions[qIdx]) {
              modifiedTest.questions.splice(qIdx, 1);
              summary = `Deleted Question #${qIdx + 1} from assessment.`;
            }
          } else if (aiScope === 'current' && modifiedTest.questions && modifiedTest.questions[currentQIndex]) {
            modifiedTest.questions.splice(currentQIndex, 1);
            summary = `Deleted Question #${currentQIndex + 1} from assessment.`;
          }
        }

        // Adding question
        if (lowerP.includes("add") || lowerP.includes("new question") || lowerP.includes("insert") || lowerP.includes("+1") || lowerP.includes("+2")) {
          const afterMatch = lowerP.match(/after\s*(?:question|q)\s*#?([0-9]+)/i);
          let insertIdx = afterMatch ? parseInt(afterMatch[1], 10) : modifiedTest.questions.length;
          if (isNaN(insertIdx) || insertIdx < 0) insertIdx = modifiedTest.questions.length;

          const newCount = lowerP.includes("2") || lowerP.includes("+2") ? 2 : 1;
          for (let i = 0; i < newCount; i++) {
            const nextNum = modifiedTest.questions.length + 1;
            const newQ = {
              id: `q_${Date.now()}_${i}`,
              text: `Evaluate the expression: $$\\lim_{x \\to 0} \\frac{\\sin(${nextNum}x)}{x}$$`,
              type: "mcq",
              options: [`$${nextNum}$`, `$0$`, `$1$`, `$\\infty$`],
              correctAnswer: `$${nextNum}$`,
              explanation: `Using fundamental limit $\\lim_{\\theta \\to 0} \\frac{\\sin\\theta}{\\theta} = 1$, we get $${nextNum}$.`,
              points: 1
            };
            modifiedTest.questions.splice(insertIdx + i, 0, newQ);
          }
          summary = `Added ${newCount} new question${newCount > 1 ? 's' : ''} to the test.`;
        }

        // Image / Diagram attachment or removal
        if (lowerP.includes("image") || lowerP.includes("diagram") || lowerP.includes("graph") || lowerP.includes("figure") || lowerP.includes("plot")) {
          const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
          const qIdx = qMatch ? parseInt(qMatch[1], 10) - 1 : (aiScope === 'current' ? currentQIndex : 0);
          if (modifiedTest.questions && modifiedTest.questions[qIdx]) {
            if (lowerP.includes("remove") || lowerP.includes("delete")) {
              delete modifiedTest.questions[qIdx].imageUrl;
              delete modifiedTest.questions[qIdx].imageWidth;
              if (modifiedTest.questions[qIdx].paperLayout) {
                delete modifiedTest.questions[qIdx].paperLayout.imageUrl;
                delete modifiedTest.questions[qIdx].paperLayout.imageWidth;
              }
              summary = `Removed diagram from Question #${qIdx + 1}.`;
            } else {
              const targetQ = modifiedTest.questions[qIdx];
              const isSolutionDiagram = lowerP.includes("solution") || lowerP.includes("explanation") || lowerP.includes("step");
              const svgDiagram = generateProceduralExamSvg({
                promptText: rawPrompt,
                questionText: targetQ?.text || '',
                options: targetQ?.options || [],
                explanation: targetQ?.explanation || '',
                targetType: isSolutionDiagram ? 'explanation' : 'question'
              });
              const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svgDiagram)}`;
              modifiedTest.questions[qIdx].imageUrl = uri;
              if (modifiedTest.questions[qIdx].paperLayout) {
                modifiedTest.questions[qIdx].paperLayout.imageUrl = uri;
              }
              summary = `Generated scientific vector diagram for Question #${qIdx + 1}.`;
            }
          }
        }

        const qMatch = lowerP.match(/(?:question|q)\s*#?([0-9]+)/i);
        if (qMatch) {
          const qIdx = parseInt(qMatch[1], 10) - 1;
          if (modifiedTest.questions && modifiedTest.questions[qIdx]) {
            if (!summary.startsWith("Deleted") && !summary.startsWith("Added") && !summary.startsWith("Generated") && !summary.startsWith("Removed")) {
              summary = `Modified Question #${qIdx + 1} based on prompt.`;
            }
          }
        } else if (aiScope === 'current' && modifiedTest.questions && modifiedTest.questions[currentQIndex]) {
          if (!summary.startsWith("Deleted") && !summary.startsWith("Added") && !summary.startsWith("Generated") && !summary.startsWith("Removed")) {
            summary = `Updated Question #${currentQIndex + 1} based on prompt.`;
          }
        }

        if (summary === "Applied requested modifications to assessment.") {
          if (modifiedTest.questions && modifiedTest.questions.length > 0) {
            modifiedTest.questions[0].explanation = `Updated explanation for: "${rawPrompt.slice(0, 40)}...". Verified answer: $${modifiedTest.questions[0].correctAnswer}$.`;
          }
          summary = `Updated assessment based on: "${rawPrompt.slice(0, 40)}..."`;
        }

        const newTxtStr = formatTestToText(modifiedTest);
        setJsonText(newTxtStr);
        parseAndSyncState(newTxtStr, true);
        setAiPromptText('');
        setAiNotice(summary);
        setSaveSuccessNotice(summary);
      }
    } catch (err: any) {
      console.error('AI Edit Test error:', err);
      setErrorMessage(err.message || 'Failed to apply AI modifications. Please try again.');
    } finally {
      setIsAiLoading(false);
    }
  };

  const jsonChangeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const handleJsonChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const prevText = jsonText;
    const newText = e.target.value;
    setJsonText(newText);
    let currentDraft = questionCodeDraft;
    if (!newText.trim()) {
      setJsonError('Input is empty.');
    } else {
      try {
        let parsed: any;
        if (isJsonFormat(newText)) {
          parsed = JSON.parse(newText);
        } else {
          parsed = parseTestFromText(newText, (topic || 'General Mathematics').trim());
        }
        if (Array.isArray(parsed.questions)) {
          const normalizedQs = parsed.questions.map((q: any, idx: number) => normalizeQuestion(q, idx));
          setQuestions(normalizedQs);
          if (parsed.title) setTitle(parsed.title);
          if (parsed.topic) {
            const topicStr = String(parsed.topic).trim();
            setTopic(topicStr);
            const isDef = DEFAULT_TOPICS.some((dt) => dt.toLowerCase() === topicStr.toLowerCase());
            if (!isDef && topicStr) {
              setIsCustomTopicActive(true);
              setCustomTopicInput(topicStr);
            } else {
              setIsCustomTopicActive(false);
              setCustomTopicInput('');
            }
          }
          const parsedTime = typeof parsed.time === 'number' ? parsed.time : (typeof parsed.timeLimitMinutes === 'number' ? parsed.timeLimitMinutes : undefined);
          if (typeof parsedTime === 'number') setTimeLimitMinutes(parsedTime);
          const safeIdx = Math.min(currentQIndex, Math.max(0, normalizedQs.length - 1));
          if (normalizedQs[safeIdx]) {
            currentDraft = formatQuestionToText(normalizedQs[safeIdx], safeIdx);
            setQuestionCodeDraft(currentDraft);
          }
        }
        setJsonError(null);
      } catch (err: any) {
        setJsonError(err.message);
      }
    }

    if (isJsonFindOpen && jsonFindQuery) {
      handlePerformJsonFind(jsonFindQuery, newText);
    }

    if (jsonChangeTimeoutRef.current) {
      clearTimeout(jsonChangeTimeoutRef.current);
      jsonChangeTimeoutRef.current = null;
    }
    pushHistory(newText, currentDraft, currentQIndex);
  };

  const codeDraftChangeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const handleCodeDraftChange = (newDraft: string) => {
    setQuestionCodeDraft(newDraft);

    if (isCodeFindOpen && codeFindQuery) {
      handlePerformCodeFind(codeFindQuery, newDraft);
    }

    if (codeDraftChangeTimeoutRef.current) {
      clearTimeout(codeDraftChangeTimeoutRef.current);
      codeDraftChangeTimeoutRef.current = null;
    }
    // Immediately record every single edit (character/digit/paste/delete) in global Undo/Redo stack
    pushHistory(jsonText, newDraft, currentQIndex);
  };

  const syncStateToJson = (
    overrideTitle = title,
    overrideTopic = topic,
    overrideTime = timeLimitMinutes,
    overrideQuestions = questions
  ) => {
    const str = formatTestToText({
      title: overrideTitle,
      topic: overrideTopic,
      timeLimitMinutes: overrideTime,
      questions: overrideQuestions,
    });
    setJsonText(str);
    setJsonError(null);
    pushHistory(str);
  };

  const copyQuestionCodeToClipboard = () => {
    const code = cardMode === 'code' 
      ? questionCodeDraft 
      : (currentQuestion ? formatQuestionToText(currentQuestion, currentQIndex) : '');
    navigator.clipboard.writeText(code);
    setCopiedQuestionCode(true);
    setTimeout(() => setCopiedQuestionCode(false), 2000);
  };

  const handleCopyJsonSchema = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopiedJsonSchema(true);
      setTimeout(() => setCopiedJsonSchema(false), 2000);
    } catch {
      // Ignore copy error
    }
  };

  const handlePasteQuestionCode = async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        setErrorMessage('Clipboard access not available in this browser environment.');
        return;
      }
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText || !clipboardText.trim()) {
        setErrorMessage('Clipboard is empty.');
        return;
      }
      const trimmed = clipboardText.trim();
      setQuestionCodeDraft(trimmed);
      setIsQuestionCodePastedNotice(true);
      setTimeout(() => setIsQuestionCodePastedNotice(false), 2000);
    } catch {
      setErrorMessage('Could not read clipboard. Please paste manually.');
    }
  };

  const handleAddNewQuestion = () => {
    const newQ: MathQuestion = {
      id: `q-${Date.now()}`,
      text: 'New Question: Enter mathematical problem statement with $\\LaTeX$ formula.',
      type: 'mcq',
      options: ['Option A', 'Option B', 'Option C', 'Option D'],
      correctAnswer: 'Option A',
      explanation: 'Explanation with mathematical proof or step-by-step solution.',
      points: 1
    };
    const newQuestions = [...questions, newQ];
    setQuestions(newQuestions);
    const newIdx = newQuestions.length - 1;
    setCurrentQIndex(newIdx);
    setQuestionCodeDraft(formatQuestionToText(newQ, newIdx));
    syncStateToJson(title, topic, timeLimitMinutes, newQuestions);
    setSaveSuccessNotice(`Added Question ${newQuestions.length}`);
    setTimeout(() => setSaveSuccessNotice(''), 2500);
  };

  const handleDuplicateCurrentQuestion = () => {
    if (!questions[currentQIndex]) return;
    const baseQ = questions[currentQIndex];
    const dupQ: MathQuestion = {
      ...JSON.parse(JSON.stringify(baseQ)),
      id: `q-${Date.now()}`,
      text: `${baseQ.text} (Copy)`,
    };
    const newQuestions = [
      ...questions.slice(0, currentQIndex + 1),
      dupQ,
      ...questions.slice(currentQIndex + 1),
    ];
    setQuestions(newQuestions);
    const newIdx = currentQIndex + 1;
    setCurrentQIndex(newIdx);
    setQuestionCodeDraft(formatQuestionToText(dupQ, newIdx));
    syncStateToJson(title, topic, timeLimitMinutes, newQuestions);
    setSaveSuccessNotice(`Duplicated Question ${currentQIndex + 1}`);
    setTimeout(() => setSaveSuccessNotice(''), 2500);
  };

  const handleDeleteCurrentQuestion = () => {
    if (questions.length <= 1) {
      setErrorMessage('Assessment must contain at least one question.');
      setTimeout(() => setErrorMessage(''), 3000);
      return;
    }
    const newQuestions = questions.filter((_, idx) => idx !== currentQIndex);
    const newIdx = Math.max(0, Math.min(newQuestions.length - 1, currentQIndex));
    setQuestions(newQuestions);
    setCurrentQIndex(newIdx);
    if (newQuestions[newIdx]) {
      setQuestionCodeDraft(formatQuestionToText(newQuestions[newIdx], newIdx));
    }
    syncStateToJson(title, topic, timeLimitMinutes, newQuestions);
    setSaveSuccessNotice('Question deleted');
    setTimeout(() => setSaveSuccessNotice(''), 2500);
  };

  const handleSelectCorrectOption = (optIdx: number) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex], correctAnswer: String(optIdx) };
    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);
    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleOpenQuestionDiagram = (index?: number, isAdd?: boolean) => {
    setDiagramModalTarget({
      isOpen: true,
      targetType: 'question',
      index,
      isAdd,
    });
  };

  const handleOpenOptionDiagram = (optIdx: number) => {
    setDiagramModalTarget({
      isOpen: true,
      targetType: 'option',
      optionIndex: optIdx,
    });
  };

  const handleOpenExplanationDiagram = (index?: number, isAdd?: boolean) => {
    setDiagramModalTarget({
      isOpen: true,
      targetType: 'explanation',
      index,
      isAdd,
    });
  };

  const handleApplyDiagram = (imageUrl: string | undefined, index?: number, isAdd?: boolean) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex] };

    if (isAdd) {
      if (imageUrl) {
        if (!targetQ.imageUrl) {
          targetQ.imageUrl = imageUrl;
          targetQ.paperLayout = {
            ...(targetQ.paperLayout || {}),
            imageUrl: imageUrl,
          };
        } else {
          const currentUrls = Array.isArray(targetQ.imageUrls) ? [...targetQ.imageUrls] : [];
          const currentWidths = Array.isArray(targetQ.imageWidths) ? [...targetQ.imageWidths] : [];
          currentUrls.push(imageUrl);
          currentWidths.push(undefined);
          targetQ.imageUrls = currentUrls;
          targetQ.imageWidths = currentWidths;
        }
      }
    } else if (index !== undefined && index >= 0) {
      if (!imageUrl) {
        const currentUrls = Array.isArray(targetQ.imageUrls) ? [...targetQ.imageUrls] : [];
        const currentWidths = Array.isArray(targetQ.imageWidths) ? [...targetQ.imageWidths] : [];
        currentUrls.splice(index, 1);
        currentWidths.splice(index, 1);
        if (currentUrls.length > 0) {
          targetQ.imageUrls = currentUrls;
          targetQ.imageWidths = currentWidths;
        } else {
          delete targetQ.imageUrls;
          delete targetQ.imageWidths;
        }
      } else {
        const currentUrls = Array.isArray(targetQ.imageUrls) ? [...targetQ.imageUrls] : [];
        currentUrls[index] = imageUrl;
        targetQ.imageUrls = currentUrls;
      }
    } else {
      if (!imageUrl) {
        delete targetQ.imageUrl;
        delete targetQ.imageWidth;
        if (targetQ.paperLayout) {
          const nextLayout = { ...targetQ.paperLayout };
          delete nextLayout.imageUrl;
          delete nextLayout.imageWidth;
          targetQ.paperLayout = nextLayout;
        }
        if (Array.isArray(targetQ.imageUrls) && targetQ.imageUrls.length > 0) {
          const currentUrls = [...targetQ.imageUrls];
          const currentWidths = Array.isArray(targetQ.imageWidths) ? [...targetQ.imageWidths] : [];
          const firstExtra = currentUrls.shift();
          const firstExtraWidth = currentWidths.shift();
          targetQ.imageUrl = firstExtra;
          targetQ.imageWidth = firstExtraWidth;
          targetQ.paperLayout = {
            ...(targetQ.paperLayout || {}),
            imageUrl: firstExtra,
            imageWidth: firstExtraWidth,
          };
          if (currentUrls.length > 0) {
            targetQ.imageUrls = currentUrls;
            targetQ.imageWidths = currentWidths;
          } else {
            delete targetQ.imageUrls;
            delete targetQ.imageWidths;
          }
        }
      } else {
        targetQ.imageUrl = imageUrl;
        targetQ.paperLayout = {
          ...(targetQ.paperLayout || {}),
          imageUrl: imageUrl,
        };
      }
    }

    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);
    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleApplyOptionDiagram = (optIdx: number, imageUrl: string | undefined) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex] };
    const optsCount = targetQ.options?.length || 4;
    const currentOptionImages = Array.isArray(targetQ.optionImages)
      ? [...targetQ.optionImages]
      : new Array(optsCount).fill(undefined);

    currentOptionImages[optIdx] = imageUrl || undefined;
    if (currentOptionImages.some(Boolean)) {
      targetQ.optionImages = currentOptionImages;
    } else {
      delete targetQ.optionImages;
    }

    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);
    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleApplyExplanationDiagram = (imageUrl: string | undefined, index?: number, isAdd?: boolean) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex] };

    if (isAdd) {
      if (imageUrl) {
        if (!targetQ.explanationImageUrl) {
          targetQ.explanationImageUrl = imageUrl;
        } else {
          const currentUrls = Array.isArray(targetQ.explanationImageUrls) ? [...targetQ.explanationImageUrls] : [];
          const currentWidths = Array.isArray(targetQ.explanationImageWidths) ? [...targetQ.explanationImageWidths] : [];
          currentUrls.push(imageUrl);
          currentWidths.push(undefined);
          targetQ.explanationImageUrls = currentUrls;
          targetQ.explanationImageWidths = currentWidths;
        }
      }
    } else if (index !== undefined && index >= 0) {
      if (!imageUrl) {
        const currentUrls = Array.isArray(targetQ.explanationImageUrls) ? [...targetQ.explanationImageUrls] : [];
        const currentWidths = Array.isArray(targetQ.explanationImageWidths) ? [...targetQ.explanationImageWidths] : [];
        currentUrls.splice(index, 1);
        currentWidths.splice(index, 1);
        if (currentUrls.length > 0) {
          targetQ.explanationImageUrls = currentUrls;
          targetQ.explanationImageWidths = currentWidths;
        } else {
          delete targetQ.explanationImageUrls;
          delete targetQ.explanationImageWidths;
        }
      } else {
        const currentUrls = Array.isArray(targetQ.explanationImageUrls) ? [...targetQ.explanationImageUrls] : [];
        currentUrls[index] = imageUrl;
        targetQ.explanationImageUrls = currentUrls;
      }
    } else {
      if (!imageUrl) {
        delete targetQ.explanationImageUrl;
        delete targetQ.explanationImageWidth;
        if (Array.isArray(targetQ.explanationImageUrls) && targetQ.explanationImageUrls.length > 0) {
          const currentUrls = [...targetQ.explanationImageUrls];
          const currentWidths = Array.isArray(targetQ.explanationImageWidths) ? [...targetQ.explanationImageWidths] : [];
          const firstExtra = currentUrls.shift();
          const firstExtraWidth = currentWidths.shift();
          targetQ.explanationImageUrl = firstExtra;
          targetQ.explanationImageWidth = firstExtraWidth;
          if (currentUrls.length > 0) {
            targetQ.explanationImageUrls = currentUrls;
            targetQ.explanationImageWidths = currentWidths;
          } else {
            delete targetQ.explanationImageUrls;
            delete targetQ.explanationImageWidths;
          }
        }
      } else {
        targetQ.explanationImageUrl = imageUrl;
      }
    }

    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);

    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleApplyModalDiagram = (imageUrl: string | undefined) => {
    if (diagramModalTarget.targetType === 'question') {
      handleApplyDiagram(imageUrl, diagramModalTarget.index, diagramModalTarget.isAdd);
    } else if (diagramModalTarget.targetType === 'option' && diagramModalTarget.optionIndex !== undefined) {
      handleApplyOptionDiagram(diagramModalTarget.optionIndex, imageUrl);
    } else if (diagramModalTarget.targetType === 'explanation') {
      handleApplyExplanationDiagram(imageUrl, diagramModalTarget.index, diagramModalTarget.isAdd);
    }
    setDiagramModalTarget((prev) => ({ ...prev, isOpen: false }));
  };

  const handleUpdateImageWidth = (imageWidth: number | undefined, index?: number) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex] };
    const roundedW = imageWidth !== undefined && imageWidth > 0 ? Math.round(imageWidth) : undefined;

    if (index !== undefined && index >= 0) {
      const currentWidths = Array.isArray(targetQ.imageWidths) ? [...targetQ.imageWidths] : [];
      while (currentWidths.length <= index) {
        currentWidths.push(undefined);
      }
      currentWidths[index] = roundedW;
      targetQ.imageWidths = currentWidths;
    } else {
      if (roundedW) {
        targetQ.imageWidth = roundedW;
        targetQ.paperLayout = {
          ...(targetQ.paperLayout || {}),
          imageWidth: roundedW,
        };
      } else {
        delete targetQ.imageWidth;
        if (targetQ.paperLayout) {
          const nextLayout = { ...targetQ.paperLayout };
          delete nextLayout.imageWidth;
          targetQ.paperLayout = nextLayout;
        }
      }
    }
    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);

    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleUpdateOptionImageWidth = (optIdx: number, width: number | undefined) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex] };
    const currentWidths = [...(targetQ.optionImageWidths || [])];
    while (currentWidths.length <= optIdx) {
      currentWidths.push(undefined);
    }
    currentWidths[optIdx] = width !== undefined && width > 0 ? Math.round(width) : undefined;
    if (currentWidths.some(Boolean)) {
      targetQ.optionImageWidths = currentWidths;
    } else {
      delete targetQ.optionImageWidths;
    }
    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);

    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleUpdateExplanationImageWidth = (imageWidth: number | undefined, index?: number) => {
    if (currentQIndex < 0 || currentQIndex >= questions.length) return;
    const updatedQuestions = [...questions];
    const targetQ = { ...updatedQuestions[currentQIndex] };
    const roundedW = imageWidth !== undefined && imageWidth > 0 ? Math.round(imageWidth) : undefined;

    if (index !== undefined && index >= 0) {
      const currentWidths = Array.isArray(targetQ.explanationImageWidths) ? [...targetQ.explanationImageWidths] : [];
      while (currentWidths.length <= index) {
        currentWidths.push(undefined);
      }
      currentWidths[index] = roundedW;
      targetQ.explanationImageWidths = currentWidths;
    } else {
      if (roundedW) {
        targetQ.explanationImageWidth = roundedW;
      } else {
        delete targetQ.explanationImageWidth;
      }
    }
    updatedQuestions[currentQIndex] = targetQ;
    setQuestions(updatedQuestions);

    const newDraft = formatQuestionToText(targetQ, currentQIndex);
    setQuestionCodeDraft(newDraft);

    syncStateToJson(title, topic, timeLimitMinutes, updatedQuestions);
  };

  const handleFormatJson = () => {
    try {
      const parsed = parseTestFromText(jsonText, (topic || 'General Mathematics').trim());
      const formatted = formatTestToText(parsed);
      setJsonText(formatted);
      setJsonError(null);
      pushHistory(formatted);
      setSaveSuccessNotice('Text Format Aligned');
      setTimeout(() => setSaveSuccessNotice(''), 2000);
    } catch (err: any) {
      setJsonError('Cannot format invalid code: ' + err.message);
    }
  };

  const handleUpdateQuestionCode = (): boolean => {
    try {
      let parsedQ: any;
      if (isJsonFormat(questionCodeDraft)) {
        parsedQ = JSON.parse(repairJsonBackslashes(questionCodeDraft));
      } else {
        parsedQ = parseQuestionFromText(questionCodeDraft, topic, currentQuestion?.id || `q-${currentQIndex + 1}`);
      }
      if (!parsedQ || typeof parsedQ !== 'object') {
        throw new Error('Question must be a valid plain text block.');
      }
      const normalizedQ = normalizeQuestion(parsedQ, currentQIndex);

      const nextQuestions = [...questions];
      if (currentQIndex >= 0 && currentQIndex < nextQuestions.length) {
        nextQuestions[currentQIndex] = normalizedQ;
      } else {
        nextQuestions.push(normalizedQ);
      }
      setQuestions(nextQuestions);

      const formattedFull = formatTestToText({
        title,
        topic,
        timeLimitMinutes,
        questions: nextQuestions,
      });
      setJsonText(formattedFull);
      parseAndSyncState(formattedFull, true);

      setQuestionCodeDraft(formatQuestionToText(normalizedQ, currentQIndex));
      return true;
    } catch (err: any) {
      setErrorMessage(err.message || 'Invalid question format');
      return false;
    }
  };

  // Safe non-destructive highlight scrolling synchronized between textarea and backdrop
  const scrollTextareaToMatch = (
    textarea: HTMLTextAreaElement | null,
    backdrop: HTMLDivElement | null,
    matchPos: number,
    queryLen: number
  ) => {
    if (!textarea) return;
    textarea.setSelectionRange(matchPos, matchPos + queryLen);
    const textBefore = textarea.value.substring(0, matchPos);
    const lineCount = textBefore.split('\n').length;
    const approxLineHeight = 18;
    const targetScrollTop = Math.max(0, (lineCount - 4) * approxLineHeight);
    textarea.scrollTop = targetScrollTop;
    if (backdrop) {
      backdrop.scrollTop = targetScrollTop;
    }
  };

  // Helper to render high-contrast, glowing search highlights on the backdrop
  const renderHighlightedBackdrop = (
    fullText: string,
    query: string,
    matches: number[],
    currentMatchIdx: number
  ) => {
    if (!query || matches.length === 0) return null;
    const qLen = query.length;
    const elements: React.ReactNode[] = [];
    let lastIndex = 0;

    matches.forEach((matchStart, idx) => {
      if (matchStart > lastIndex) {
        elements.push(fullText.slice(lastIndex, matchStart));
      }
      const isCurrent = idx === currentMatchIdx;
      const matchText = fullText.slice(matchStart, matchStart + qLen);
      elements.push(
        <mark
          key={`match-${matchStart}-${idx}`}
          className={
            isCurrent
              ? 'bg-amber-400 text-slate-950 font-bold rounded-xs ring-2 ring-amber-300 shadow-md px-0.5'
              : 'bg-emerald-500/50 text-white font-medium rounded-xs px-0.5'
          }
        >
          {matchText}
        </mark>
      );
      lastIndex = matchStart + qLen;
    });

    if (lastIndex < fullText.length) {
      elements.push(fullText.slice(lastIndex));
    }

    return elements;
  };

  // FIND LOGIC: JSON SCHEMA EDITOR
  const handlePerformJsonFind = useCallback((query: string, targetText = jsonText) => {
    if (!query.trim()) {
      setJsonFindMatches([]);
      setJsonFindCurrentIdx(0);
      return;
    }
    const lowerQuery = query.toLowerCase();
    const lowerText = targetText.toLowerCase();
    const indices: number[] = [];
    let startPos = 0;
    while ((startPos = lowerText.indexOf(lowerQuery, startPos)) !== -1) {
      indices.push(startPos);
      startPos += lowerQuery.length || 1;
    }
    setJsonFindMatches(indices);
    setJsonFindCurrentIdx(indices.length > 0 ? 0 : -1);

    if (indices.length > 0 && jsonTextareaRef.current) {
      scrollTextareaToMatch(jsonTextareaRef.current, jsonBackdropRef.current, indices[0], query.length);
    }
  }, [jsonText]);

  const handleJsonFindNavigate = (direction: 'next' | 'prev') => {
    if (jsonFindMatches.length === 0 || !jsonFindQuery) return;
    let nextIdx = direction === 'next' ? jsonFindCurrentIdx + 1 : jsonFindCurrentIdx - 1;
    if (nextIdx >= jsonFindMatches.length) nextIdx = 0;
    if (nextIdx < 0) nextIdx = jsonFindMatches.length - 1;

    setJsonFindCurrentIdx(nextIdx);
    const matchPos = jsonFindMatches[nextIdx];
    if (jsonTextareaRef.current) {
      scrollTextareaToMatch(jsonTextareaRef.current, jsonBackdropRef.current, matchPos, jsonFindQuery.length);
    }
  };

  // FIND LOGIC: CODE REVIEW EDITOR
  const handlePerformCodeFind = useCallback((query: string, targetDraft = questionCodeDraft) => {
    if (!query.trim()) {
      setCodeFindMatches([]);
      setCodeFindCurrentIdx(0);
      return;
    }
    const lowerQuery = query.toLowerCase();
    const lowerText = targetDraft.toLowerCase();
    const indices: number[] = [];
    let startPos = 0;
    while ((startPos = lowerText.indexOf(lowerQuery, startPos)) !== -1) {
      indices.push(startPos);
      startPos += lowerQuery.length || 1;
    }
    setCodeFindMatches(indices);
    setCodeFindCurrentIdx(indices.length > 0 ? 0 : -1);

    if (indices.length > 0 && codeDraftTextareaRef.current) {
      scrollTextareaToMatch(codeDraftTextareaRef.current, codeBackdropRef.current, indices[0], query.length);
    }
  }, [questionCodeDraft]);

  const handleCodeFindNavigate = (direction: 'next' | 'prev') => {
    if (codeFindMatches.length === 0 || !codeFindQuery) return;
    let nextIdx = direction === 'next' ? codeFindCurrentIdx + 1 : codeFindCurrentIdx - 1;
    if (nextIdx >= codeFindMatches.length) nextIdx = 0;
    if (nextIdx < 0) nextIdx = codeFindMatches.length - 1;

    setCodeFindCurrentIdx(nextIdx);
    const matchPos = codeFindMatches[nextIdx];
    if (codeDraftTextareaRef.current) {
      scrollTextareaToMatch(codeDraftTextareaRef.current, codeBackdropRef.current, matchPos, codeFindQuery.length);
    }
  };

  const handleExportCurrentTest = (format: 'txt' | 'json' = 'txt') => {
    try {
      let exportObj: MathTest;
      let usedStateFallback = false;

      try {
        const parsed = isJsonFormat(jsonText)
          ? JSON.parse(jsonText)
          : parseTestFromText(jsonText, topic);
        exportObj = {
          id: editingTestId || `custom-test-${Date.now()}`,
          title: parsed.title || title || 'Untitled Math Test',
          description: parsed.description || description || '',
          topic: parsed.topic || topic || 'General Mathematics',
          difficulty: parsed.difficulty || (initialTest?.difficulty as any) || 'Medium',
          timeLimitMinutes: parsed.timeLimitMinutes ?? timeLimitMinutes,
          passingScorePercentage: parsed.passingScorePercentage ?? passingScorePercentage,
          questions: Array.isArray(parsed.questions) && parsed.questions.length > 0 ? parsed.questions : questions,
          authorId: currentUser?.uid || auth.currentUser?.uid || getCachedAuthUser()?.uid || 'local-user',
          authorName: currentUser?.displayName || auth.currentUser?.displayName || getCachedAuthUser()?.displayName || 'Teacher',
          isPublic: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      } catch {
        // Fallback to active editor state if jsonText contains a syntax error
        usedStateFallback = true;
        exportObj = {
          id: editingTestId || `custom-test-${Date.now()}`,
          title: title || 'Untitled Math Test',
          description: description || '',
          topic: topic || 'General Mathematics',
          difficulty: (initialTest?.difficulty as any) || 'Medium',
          timeLimitMinutes: timeLimitMinutes,
          passingScorePercentage: passingScorePercentage,
          questions: questions,
          authorId: currentUser?.uid || auth.currentUser?.uid || getCachedAuthUser()?.uid || 'local-user',
          authorName: currentUser?.displayName || auth.currentUser?.displayName || getCachedAuthUser()?.displayName || 'Teacher',
          isPublic: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }

      const safeTitle = (exportObj.title || 'math_test').replace(/\s+/g, '_').replace(/[^\w-]/g, '').toLowerCase() || 'math_test';

      if (format === 'txt') {
        const textContent = formatTestToText(exportObj);
        const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
        const fileName = `${safeTitle}.txt`;
        triggerBlobDownload(blob, fileName);

        if (onExportJson) {
          onExportJson(exportObj, 'txt');
        }

        setIsActionsMenuOpen(false);
        setSaveSuccessNotice(
          usedStateFallback
            ? `Exported "${exportObj.title}" to ${fileName} (plain text, recovered from state)`
            : `Exported "${exportObj.title}" to ${fileName}`
        );
      } else {
        const jsonString = JSON.stringify(exportObj, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
        const fileName = `${safeTitle}.json`;
        triggerBlobDownload(blob, fileName);

        if (onExportJson) {
          onExportJson(exportObj, 'json');
        }

        setIsActionsMenuOpen(false);
        setSaveSuccessNotice(
          usedStateFallback
            ? `Exported "${exportObj.title}" to ${fileName} (recovered from active test state)`
            : `Exported "${exportObj.title}" to ${fileName}`
        );
      }

      setTimeout(() => setSaveSuccessNotice(''), 3500);
    } catch (err: any) {
      setErrorMessage(`Export failed: ${err.message || 'Unknown error'}`);
      setTimeout(() => setErrorMessage(''), 3500);
    }
  };

  const handleDownloadSampleText = () => {
    const textContent = formatTestToText(SAMPLE_DYNAMIC_TEST_TEMPLATE);
    const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, 'sample_math_test_template.txt');

    setSaveSuccessNotice('Downloaded Sample Dynamic .txt Template');
    setTimeout(() => setSaveSuccessNotice(''), 3000);
    setIsActionsMenuOpen(false);
  };

  const handleLoadSampleJsonInEditor = () => {
    if (onUnloadTest) {
      onUnloadTest();
    }
    setEditingTestId(null);

    const sampleTemplate = SAMPLE_DYNAMIC_TEST_TEMPLATE;
    const sampleQuestions = SAMPLE_DYNAMIC_TEST_QUESTIONS.map((q, idx) => normalizeQuestion(q, idx));

    setTitle(sampleTemplate.title || 'Sample Mathematics Assessment');
    setDescription(sampleTemplate.description || '');
    setTopic((sampleTemplate.topic as string) || 'Statics, Dynamics & Conic Sections');
    setTimeLimitMinutes(sampleTemplate.timeLimitMinutes || sampleTemplate.time || 15);
    setPassingScorePercentage(70);
    setQuestions(sampleQuestions);
    setCurrentQIndex(0);

    const textString = formatTestToText(sampleTemplate);
    setJsonText(textString);
    const firstDraft = formatQuestionToText(sampleQuestions[0], 0);
    setQuestionCodeDraft(firstDraft);

    historyRef.current = {
      stack: [{ jsonText: textString, questionCodeDraft: firstDraft, currentQIndex: 0 }],
      index: 0,
    };
    setHistoryVersion((v) => v + 1);
    setJsonError(null);

    // Switch view to txt Editor
    setMobileTab('editor');
    if (layoutMode === 'canvas') {
      setLayoutMode('split');
    }

    setSaveSuccessNotice('Loaded Sample Dynamic Template in TestCodeEditor<TXT>.');
    setTimeout(() => setSaveSuccessNotice(''), 3500);
  };

  const handleProcessImportJson = (text: string) => {
    try {
      setImportError(null);
      let parsed: any;
      let parseResultErrors: any[] = [];
      let hasRepairs = false;

      if (!isJsonFormat(text)) {
        parsed = parseTestFromText(text, (topic || 'General Mathematics').trim());
      } else {
        const parseResult = parseAssessmentJsonFaultTolerant(text);
        parsed = parseResult.test;
        parseResultErrors = parseResult.errors;
        hasRepairs = parseResult.hasRepairs;
      }

      let importedQuestions: MathQuestion[] = [];
      let importedTitle = 'Imported Assessment';
      let importedTopic: MathTopic = 'Matrices and Determinants';
      let importedDesc = 'Imported assessment';
      let importedTime = 15;
      let importedPassing = 60;

      if (Array.isArray(parsed)) {
        importedQuestions = parsed;
      } else if (parsed && typeof parsed === 'object') {
        importedTitle = parsed.title || importedTitle;
        importedTopic = (parsed.topic as MathTopic) || importedTopic;
        importedDesc = parsed.description || importedDesc;
        importedTime = parsed.timeLimitMinutes ?? parsed.time ?? importedTime;
        importedPassing = parsed.passingScorePercentage ?? importedPassing;
        importedQuestions = parsed.questions || [];
      }

      if (!importedQuestions || importedQuestions.length === 0) {
        throw new Error('No valid questions found in imported file.');
      }

      // Check if the current test in the editor is a default untouched template OR a real/previous test
      const isDefaultNewTest = 
        !editingTestId && 
        (title.trim() === 'New Mathematics Assessment' || title.trim() === '' || title.trim() === 'Untitled Assessment') &&
        questions.length <= 2 &&
        (questions[0]?.text?.includes('calculate the determinant') || questions[0]?.text?.includes('Enter mathematical problem'));

      let savedPreviousTitle = '';
      if (!isDefaultNewTest && questions.length > 0 && title.trim()) {
        try {
          const currentFinalTopic = (topic || 'General Mathematics').trim();
          const prevTestId = editingTestId || `test-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
          const prevTestPayload: MathTest = {
            id: prevTestId,
            title: title.trim(),
            description: description.trim() || 'Curated mock assessment.',
            topic: currentFinalTopic,
            difficulty: (initialTest?.difficulty as any) || 'Medium',
            timeLimitMinutes: timeLimitMinutes,
            passingScorePercentage: passingScorePercentage,
            questions: questions.map((q, idx) => normalizeQuestion(q, idx)),
            authorId: currentUser?.uid || auth.currentUser?.uid || getCachedAuthUser()?.uid || 'local-user',
            authorName: currentUser?.displayName || auth.currentUser?.displayName || getCachedAuthUser()?.displayName || 'Teacher',
            isPublic: true,
            createdAt: initialTest?.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          saveCustomTopic(currentFinalTopic);
          onSaveTest(prevTestPayload);
          savedPreviousTitle = prevTestPayload.title;
        } catch (prevErr) {
          console.warn('Could not auto-save previous test before import:', prevErr);
        }
      }

      // Assign a fresh, unique ID for the imported test so it never overwrites the old test
      const currentPrevId = editingTestId;
      let newImportedTestId = `test-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      if (
        parsed.id &&
        typeof parsed.id === 'string' &&
        parsed.id !== currentPrevId &&
        !allTests?.some((t) => t.id === parsed.id)
      ) {
        newImportedTestId = parsed.id;
      }
      setEditingTestId(newImportedTestId);

      const importedTopicFinal = importedTopic.trim() || 'General Mathematics';
      saveCustomTopic(importedTopicFinal);

      const normalizedImportedQs = importedQuestions.map((q: any, idx: number) => normalizeQuestion(q, idx));

      // Build and immediately save the imported test payload separately
      const importedTestPayload: MathTest = {
        id: newImportedTestId,
        title: importedTitle.trim(),
        description: importedDesc.trim(),
        topic: importedTopicFinal,
        difficulty: (parsed.difficulty as DifficultyLevel) || 'Medium',
        timeLimitMinutes: importedTime,
        passingScorePercentage: importedPassing,
        questions: normalizedImportedQs,
        paperSignature: computePaperStructureSignature(normalizedImportedQs),
        paperRevision: 1,
        authorId: currentUser?.uid || auth.currentUser?.uid || getCachedAuthUser()?.uid || 'local-user',
        authorName: currentUser?.displayName || auth.currentUser?.displayName || getCachedAuthUser()?.displayName || 'Teacher',
        isPublic: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const formatted = formatTestToText(importedTestPayload);
      setJsonText(formatted);
      parseAndSyncState(formatted, true);

      // Save the imported test as well so both tests exist independently in library & database
      onSaveTest(importedTestPayload);
      
      if (parseResultErrors.length > 0) {
        const errorSummary = parseResultErrors.map(e => e.message).join(' | ');
        const firstErrQNum = parseResultErrors[0].questionNumber;
        const validCount = importedQuestions.filter(q => !(q as any)._hasSyntaxError).length;
        const alertMsg = `${errorSummary}. Accepted ${validCount} valid question${validCount === 1 ? '' : 's'} as is. Navigated to Question ${firstErrQNum} for correction.`;
        setErrorMessage(alertMsg);
        setSaveSuccessNotice(alertMsg);
        const errIndex = firstErrQNum - 1;
        if (errIndex >= 0 && errIndex < normalizedImportedQs.length) {
          setCurrentQIndex(errIndex);
        }
        setImportSuccess(`Imported with ${parseResultErrors.length} issue(s) flagged: ${parseResultErrors.map(e => `Question ${e.questionNumber}`).join(', ')}`);
        setTimeout(() => setSaveSuccessNotice(''), 8000);
        setTimeout(() => {
          setIsImportModalOpen(false);
          setImportSuccess(null);
        }, 1800);
      } else {
        const successMsg = hasRepairs
          ? `Imported and saved "${importedTitle}" (${importedQuestions.length} questions, auto-repaired LaTeX backslashes).`
          : `Imported and saved "${importedTitle}" (${importedQuestions.length} questions).`;
        setImportSuccess(`Successfully loaded and saved ${importedQuestions.length} questions!`);
        const noticeMsg = savedPreviousTitle
          ? `Saved previous test "${savedPreviousTitle}" and loaded imported test "${importedTitle}".`
          : successMsg;
        setSaveSuccessNotice(noticeMsg);
        setTimeout(() => setSaveSuccessNotice(''), 4500);
        setTimeout(() => {
          setIsImportModalOpen(false);
          setImportSuccess(null);
        }, 800);
      }
    } catch (err: any) {
      setImportError(err.message || 'Invalid format');
    }
  };

  const handleFileUpload = (file: File) => {
    if (!file) return;
    setImportError(null);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        if (content) {
          setImportJsonText(content);
          handleProcessImportJson(content);
        } else {
          setImportError('File is empty.');
        }
      } catch (err: any) {
        setImportError(err.message || 'Error processing selected file');
      }
    };
    reader.onerror = () => {
      setImportError('Failed to read file from device storage.');
    };
    reader.readAsText(file);
  };

  const handlePasteJsonData = async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        setErrorMessage('Clipboard access not available in this browser environment.');
        return;
      }
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText || !clipboardText.trim()) {
        setErrorMessage('Clipboard is empty. Copy test code or JSON first.');
        return;
      }
      const trimmed = clipboardText.trim();
      // Validate or parse into the editor
      const success = parseAndSyncState(trimmed, true);
      setJsonText(trimmed);
      if (success) {
        setIsJsonPastedNotice(true);
        setSaveSuccessNotice(isJsonFormat(trimmed) ? 'JSON pasted and synchronized successfully!' : 'Test code pasted and synchronized successfully!');
        setTimeout(() => {
          setIsJsonPastedNotice(false);
          setSaveSuccessNotice('');
        }, 2200);
      } else {
        // If incomplete or raw snippet, still update jsonText so user can edit it
        setIsJsonPastedNotice(true);
        setTimeout(() => setIsJsonPastedNotice(false), 2000);
      }
    } catch (err: any) {
      setErrorMessage('Could not read clipboard. Please paste manually or check permissions.');
    }
  };

  const handleRequestSave = () => {
    try {
      const parsed = isJsonFormat(jsonText)
        ? JSON.parse(jsonText)
        : parseTestFromText(jsonText, topic);
      if (!parsed.title || !parsed.title.trim()) {
        setErrorMessage('Test title is required.');
        return;
      }
      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        setErrorMessage('Please include at least 1 question.');
        return;
      }

      if (editingTestId) {
        const existingTarget =
          allTests.find((t) => t.id === editingTestId) ||
          (initialTest?.id === editingTestId ? initialTest : null);
        // Snapshot pre-edit questions & version before preserving locally so Revise diffs remain intact
        if (existingTarget && preSaveSnapshotRef.current?.testId !== editingTestId) {
          preSaveSnapshotRef.current = {
            testId: editingTestId,
            questions: Array.isArray(existingTarget.questions) ? [...existingTarget.questions] : [],
            paperRevision: existingTarget.paperRevision || 1,
            revisionNumber: existingTarget.revisionNumber || 1,
          };
        }
        const mins =
          typeof parsed.time === 'number'
            ? parsed.time
            : typeof parsed.timeLimitMinutes === 'number'
              ? parsed.timeLimitMinutes
              : timeLimitMinutes;
        const normalizedLocalQs = Array.isArray(parsed.questions)
          ? parsed.questions.map((q: any, idx: number) => {
              const existingStateQ = questions[idx];
              const mergedQ =
                existingStateQ?.paperLayout && !q.paperLayout
                  ? { ...q, paperLayout: existingStateQ.paperLayout }
                  : q;
              return normalizeQuestion(mergedQ, idx);
            })
          : questions.map((q, idx) => normalizeQuestion(q, idx));
        const localPreservePayload: MathTest = {
          ...(existingTarget || ({} as any)),
          id: editingTestId,
          title: (parsed.title || title || 'New Mathematics Assessment').trim(),
          description: parsed.description?.trim() || existingTarget?.description || 'Curated mock assessment with derivations.',
          topic: (parsed.topic || topic || 'General Mathematics').trim(),
          difficulty: (parsed.difficulty as DifficultyLevel) || existingTarget?.difficulty || 'Medium',
          time: mins,
          timeLimitMinutes: mins,
          passingScorePercentage:
            typeof parsed.passingScorePercentage === 'number'
              ? parsed.passingScorePercentage
              : existingTarget?.passingScorePercentage || 60,
          questions: normalizedLocalQs,
          paperRevision: preSaveSnapshotRef.current?.paperRevision || existingTarget?.paperRevision || 1,
          revisionNumber: preSaveSnapshotRef.current?.revisionNumber || existingTarget?.revisionNumber || 1,
          updatedAt: new Date().toISOString(),
        };
        onSaveTest(localPreservePayload, { mode: 'local_only' });
        setSelectedReviseBatchIds(linkedPublishedBatches.map((b) => b.id));
      }

      setForceNewPaperVersion(false);
      setIsSaveConfirmModalOpen(true);
    } catch {
      setErrorMessage('Cannot save: test code syntax is invalid. Please fix errors before saving.');
    }
  };

  const handleOpenRevisePanel = () => {
    try {
      const parsed = isJsonFormat(jsonText)
        ? JSON.parse(jsonText)
        : parseTestFromText(jsonText, topic);
      const normalizedQs = Array.isArray(parsed.questions)
        ? parsed.questions.map((q: any, idx: number) => {
            const existingStateQ = questions[idx];
            const mergedQ =
              existingStateQ?.paperLayout && !q.paperLayout
                ? { ...q, paperLayout: existingStateQ.paperLayout }
                : q;
            return normalizeQuestion(mergedQ, idx);
          })
        : questions.map((q, idx) => normalizeQuestion(q, idx));

      const existingTarget = editingTestId
        ? allTests.find((t) => t.id === editingTestId) || (initialTest?.id === editingTestId ? initialTest : null)
        : null;
      const prevQuestions =
        preSaveSnapshotRef.current?.testId === editingTestId
          ? preSaveSnapshotRef.current.questions
          : existingTarget?.questions || [];
      const diffs = diffTestQuestionsForRevision(prevQuestions, normalizedQs);
      const initialConfigs: Record<string, { graceMode: 'none' | 'all' | 'attempted'; isDropped: boolean; keepSnapshot: boolean }> = {};
      normalizedQs.forEach((nq: MathQuestion, idx: number) => {
        const qId = nq.id || `q_${idx + 1}`;
        const matchedDiff = diffs.find((d) => d.index === idx);
        initialConfigs[qId] = {
          graceMode: nq.graceMode || 'none',
          isDropped: Boolean(nq.isDropped),
          keepSnapshot: Boolean(matchedDiff?.textOrOptionsChanged && matchedDiff?.prevQuestion),
        };
      });
      setReviseDiffs(diffs);
      setReviseConfigs(initialConfigs);
      setReviseShowAllQuestions(diffs.length === 0);
      if (selectedReviseBatchIds.length === 0 && linkedPublishedBatches.length > 0) {
        setSelectedReviseBatchIds(linkedPublishedBatches.map((b) => b.id));
      }
      setIsSaveConfirmModalOpen(false);
      setIsRevisePanelOpen(true);
    } catch (err: any) {
      setErrorMessage(`Could not prepare revision view: ${err.message}`);
      setIsSaveConfirmModalOpen(false);
    }
  };

  const handleConfirmSave = (saveMode: 'auto' | 'revise' | 'new_session' = 'auto') => {
    try {
      const parsed = isJsonFormat(jsonText)
        ? JSON.parse(jsonText)
        : parseTestFromText(jsonText, topic);
      const finalTopic = (parsed.topic || topic || 'General Mathematics').trim();
      const mins = typeof parsed.time === 'number' ? parsed.time : (typeof parsed.timeLimitMinutes === 'number' ? parsed.timeLimitMinutes : timeLimitMinutes);
      const baseNormalizedQs = Array.isArray(parsed.questions)
        ? parsed.questions.map((q: any, idx: number) => {
            const existingStateQ = questions[idx];
            const mergedQ =
              existingStateQ?.paperLayout && !q.paperLayout
                ? { ...q, paperLayout: existingStateQ.paperLayout }
                : q;
            return normalizeQuestion(mergedQ, idx);
          })
        : questions.map((q, idx) => normalizeQuestion(q, idx));

      const existingTargetRaw = editingTestId
        ? allTests.find((t) => t.id === editingTestId) || (initialTest?.id === editingTestId ? initialTest : null)
        : null;
      const snap = preSaveSnapshotRef.current?.testId === editingTestId ? preSaveSnapshotRef.current : null;
      const existingTarget = existingTargetRaw
        ? {
            ...existingTargetRaw,
            ...(snap
              ? {
                  questions: snap.questions,
                  paperRevision: snap.paperRevision,
                  revisionNumber: snap.revisionNumber,
                }
              : {}),
          }
        : null;

      const normalizedQs = baseNormalizedQs.map((q: MathQuestion, idx: number) => {
        const qId = q.id || `q_${idx + 1}`;
        const prevQ =
          existingTarget?.questions?.find((pq) => pq.id && pq.id === qId) ||
          existingTarget?.questions?.[idx];
        if (saveMode !== 'revise') {
          return q;
        }
        const cfg = reviseConfigs[qId];
        const nextGrace = cfg?.isDropped ? 'all' : (cfg?.graceMode || q.graceMode || 'none');
        const keepSnap = cfg?.keepSnapshot && prevQ;
        return {
          ...q,
          id: prevQ?.id || qId,
          graceMode: nextGrace,
          isDropped: Boolean(cfg?.isDropped),
          previousSnapshot: keepSnap
            ? {
                text: String(prevQ.text || prevQ.question || ''),
                options: Array.isArray(prevQ.options) ? [...prevQ.options] : [],
                correctAnswer: Number(prevQ.correctAnswer ?? 0),
                explanation: prevQ.explanation || prevQ.solution || undefined,
              }
            : q.previousSnapshot,
        };
      });

      const versionInfo = resolveTestPaperVersion(
        normalizedQs,
        existingTarget,
        forceNewPaperVersion || saveMode === 'new_session',
        saveMode
      );
      const nextRevisionNumber =
        saveMode === 'revise'
          ? (typeof existingTarget?.revisionNumber === 'number' ? existingTarget.revisionNumber : 1) + 1
          : versionInfo.didBumpRevision
            ? 1
            : (existingTarget?.revisionNumber || 1);

      const testPayload: MathTest = {
        id: editingTestId || `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: (parsed.title || title || 'New Mathematics Assessment').trim(),
        description: parsed.description?.trim() || 'Curated mock assessment with derivations.',
        topic: finalTopic,
        difficulty: (parsed.difficulty as DifficultyLevel) || 'Medium',
        time: mins,
        timeLimitMinutes: mins,
        passingScorePercentage: typeof parsed.passingScorePercentage === 'number' ? parsed.passingScorePercentage : 60,
        questions: normalizedQs,
        paperSignature: versionInfo.paperSignature,
        paperRevision: versionInfo.paperRevision,
        revisionNumber: nextRevisionNumber,
        ...(saveMode === 'revise' ? { revisedAt: new Date().toISOString() } : {}),
        authorId: currentUser?.uid || auth.currentUser?.uid || getCachedAuthUser()?.uid || 'local-user',
        authorName: currentUser?.displayName || auth.currentUser?.displayName || getCachedAuthUser()?.displayName || 'Teacher',
        isPublic: true,
        createdAt: initialTest?.createdAt || existingTarget?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      saveCustomTopic(finalTopic);
      setIsSaveConfirmModalOpen(false);
      setIsRevisePanelOpen(false);
      setForceNewPaperVersion(false);
      preSaveSnapshotRef.current = null;
      setEditingTestId(testPayload.id);
      const targetBatchIds =
        saveMode === 'revise'
          ? selectedReviseBatchIds
          : saveMode === 'new_session'
            ? linkedPublishedBatches.map((b) => b.id)
            : undefined;
      onSaveTest(testPayload, {
        mode: saveMode === 'revise' || saveMode === 'new_session' ? saveMode : undefined,
        targetBatchIds,
      });
      setSaveSuccessNotice(
        saveMode === 'revise'
          ? `Assessment "${testPayload.title}" revised (v${versionInfo.paperRevision}.${nextRevisionNumber}) & leaderboard recomputed!`
          : versionInfo.didBumpRevision
            ? `Assessment "${testPayload.title}" saved as Paper v${versionInfo.paperRevision} (new session)!`
            : `Assessment "${testPayload.title}" saved successfully!`
      );
      setTimeout(() => setSaveSuccessNotice(''), 3500);
    } catch (err: any) {
      setErrorMessage(`Save failed: ${err.message}`);
      setIsSaveConfirmModalOpen(false);
      setIsRevisePanelOpen(false);
    }
  };

  const handleLoadPreviousTest = async (t: MathTest) => {
    if (loadingHistoryTestId) return;
    try {
      let sourceTest = t;
      if (!Array.isArray(sourceTest.questions) || sourceTest.questions.length === 0) {
        setLoadingHistoryTestId(t.id);
        const targetUid = currentUser?.uid || getCachedAuthUser()?.uid || null;
        const hydrated = await loadFullTestOnDemand(
          t.id,
          allTests,
          targetUid,
          (t as any).batchId || null,
          (t as any).catalogChunkId || (t as any).chunkId || null
        );
        if (hydrated && Array.isArray(hydrated.questions) && hydrated.questions.length > 0) {
          sourceTest = hydrated;
        }
      }

      setEditingTestId(sourceTest.id);
      setTitle(sourceTest.title || 'Untitled Assessment');
      setDescription(sourceTest.description || '');
      const testTopic = (sourceTest.topic || 'Matrices and Determinants').trim();
      setTopic(testTopic);
      const isDef = DEFAULT_TOPICS.some((dt) => dt.toLowerCase() === testTopic.toLowerCase());
      if (!isDef && testTopic) {
        setIsCustomTopicActive(true);
        setCustomTopicInput(testTopic);
      } else {
        setIsCustomTopicActive(false);
        setCustomTopicInput('');
      }
      const mins = sourceTest.timeLimitMinutes ?? (sourceTest as any).time ?? 15;
      setTimeLimitMinutes(mins);
      setPassingScorePercentage(sourceTest.passingScorePercentage ?? 60);
      const normalizedQs = (sourceTest.questions || []).map((q, idx) => normalizeQuestion(q, idx));
      setQuestions(normalizedQs);
      setCurrentQIndex(0);

      const formatted = formatTestToText({
        title: sourceTest.title || 'Untitled Assessment',
        topic: testTopic,
        timeLimitMinutes: mins,
        questions: normalizedQs,
      });
      setJsonText(formatted);

      // Synchronize question code draft for first question so Canvas and Code Review immediately update
      const firstQ = normalizedQs[0];
      const firstDraft = firstQ ? formatQuestionToText(firstQ, 0) : '';
      setQuestionCodeDraft(firstDraft);

      pushHistory(formatted, firstDraft, 0);
      setIsHistoryDrawerOpen(false);
      setSaveSuccessNotice(`Loaded "${sourceTest.title}" (${normalizedQs.length} Qs).`);
      setTimeout(() => setSaveSuccessNotice(''), 3000);
    } catch (err: any) {
      console.error('Failed to load assessment from history:', err);
      setErrorMessage(`Failed to load assessment: ${err?.message || err}`);
      setIsHistoryDrawerOpen(false);
    } finally {
      setLoadingHistoryTestId(null);
    }
  };

  const handleConfirmDelete = () => {
    if (testToDeleteId && onDeleteTest) {
      onDeleteTest(testToDeleteId);
      setTestToDeleteId(null);
      setSaveSuccessNotice('Assessment deleted from library.');
      setTimeout(() => setSaveSuccessNotice(''), 3500);
      if (editingTestId === testToDeleteId) {
        setEditingTestId(null);
        const defaultTest = { ...DEFAULT_TEST_TEMPLATE, id: `test-${Date.now()}` };
        setTitle(defaultTest.title || 'Sample Mathematics Assessment');
        setDescription(defaultTest.description || '');
        setTopic((defaultTest.topic as string) || 'Statics, Dynamics & Conic Sections');
        setTimeLimitMinutes(defaultTest.timeLimitMinutes || defaultTest.time || 15);
        setPassingScorePercentage(70);
        setQuestions((defaultTest.questions || []).map((q, idx) => normalizeQuestion(q, idx)));
        setCurrentQIndex(0);
        const formatted = formatTestToText(defaultTest as any);
        setJsonText(formatted);
        pushHistory(formatted);
      }
    }
  };

  const handleStartResize = (e: React.PointerEvent | React.MouseEvent | React.TouchEvent) => {
    if (isResizing.current) return;
    if ('button' in e && typeof e.button === 'number' && e.button !== 0 && !('touches' in e)) {
      return;
    }
    try {
      e.preventDefault();
    } catch {
      // Passive touchstart cannot call preventDefault; touchAction: 'none' handles scroll suppression
    }
    e.stopPropagation();

    isResizing.current = true;
    setIsResizingActive(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    let activePointerId: number | null = null;
    if ('pointerId' in e && typeof e.pointerId === 'number') {
      activePointerId = e.pointerId;
      try {
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    }

    const updateWidthFromClientX = (clientX: number) => {
      if (!isResizing.current) return;
      const container = document.getElementById('split-editor-container');
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const x = clientX - rect.left;
      const percent = (x / rect.width) * 100;
      const clamped = Math.max(25, Math.min(75, percent));
      setLeftWidthPercent(clamped);
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (!isResizing.current) return;
      if (activePointerId !== null && moveEvent.pointerId !== activePointerId) return;
      try {
        moveEvent.preventDefault();
      } catch {
        // Ignore
      }
      updateWidthFromClientX(moveEvent.clientX);
    };

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isResizing.current) return;
      updateWidthFromClientX(moveEvent.clientX);
    };

    const handleTouchMove = (moveEvent: TouchEvent) => {
      if (!isResizing.current || moveEvent.touches.length === 0) return;
      try {
        moveEvent.preventDefault();
      } catch {
        // Ignore
      }
      updateWidthFromClientX(moveEvent.touches[0].clientX);
    };

    const handleEnd = () => {
      if (!isResizing.current) return;
      isResizing.current = false;
      setIsResizingActive(false);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleEnd);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleEnd);
      window.removeEventListener('touchcancel', handleEnd);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleEnd);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleEnd);
    window.addEventListener('touchcancel', handleEnd);
  };

  const handleCreateNewBlankTest = () => {
    handleLoadSampleJsonInEditor();
  };

  const handleOpenHistoryDrawer = () => {
    setHistorySearchQuery('');
    setHistoryTopicFilter('all');
    setIsHistoryDrawerOpen(true);
  };

  // Filter & sort saved tests in History modal
  const filteredAllTests = allTests
    .filter((t) => {
      if (historyTopicFilter !== 'all' && (t.topic || '').toLowerCase() !== historyTopicFilter.toLowerCase()) {
        return false;
      }
      if (!historySearchQuery.trim()) return true;
      const q = historySearchQuery.toLowerCase();
      return (
        (t.title && t.title.toLowerCase().includes(q)) ||
        (t.topic && t.topic.toLowerCase().includes(q)) ||
        (t.description && t.description.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      if (historySortBy === 'title') {
        return (a.title || '').localeCompare(b.title || '');
      }
      if (historySortBy === 'questions') {
        const countB = b.questions?.length || (b as any).questionCount || 0;
        const countA = a.questions?.length || (a as any).questionCount || 0;
        return countB - countA;
      }
      // 'recent' by createdAt or updatedAt
      const dateA = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const dateB = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return dateB - dateA;
    });

  // Keyboard Navigation for Live Preview (Left / Right Arrow or P / N when not typing in an input/textarea)
  useEffect(() => {
    const handleNavKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          (target.getAttribute && target.getAttribute('role') === 'textbox'))
      ) {
        return;
      }

      if (isHistoryDrawerOpen || isImportModalOpen || isSaveConfirmModalOpen || testToDeleteId) {
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'p' || e.key === 'P') {
        if (currentQIndex > 0) {
          e.preventDefault();
          const prevIdx = currentQIndex - 1;
          setCurrentQIndex(prevIdx);
          if (cardMode === 'code' && questions[prevIdx]) {
            setQuestionCodeDraft(formatQuestionToText(questions[prevIdx], prevIdx));
          }
        }
      } else if (e.key === 'ArrowRight' || e.key === 'n' || e.key === 'N') {
        if (currentQIndex < questions.length - 1) {
          e.preventDefault();
          const nextIdx = currentQIndex + 1;
          setCurrentQIndex(nextIdx);
          if (cardMode === 'code' && questions[nextIdx]) {
            setQuestionCodeDraft(formatQuestionToText(questions[nextIdx], nextIdx));
          }
        }
      }
    };

    window.addEventListener('keydown', handleNavKeyDown);
    return () => window.removeEventListener('keydown', handleNavKeyDown);
  }, [currentQIndex, questions, cardMode, isHistoryDrawerOpen, isImportModalOpen, isSaveConfirmModalOpen, testToDeleteId]);

  return (
    <div 
      className={`fixed inset-0 bg-white dark:bg-[#0b0c10] text-slate-900 dark:text-zinc-100 h-[100dvh] max-h-screen px-2 sm:px-4 md:px-6 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.45rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] pb-[calc(max(0.5rem,env(safe-area-inset-bottom,0px))+0.25rem)] overflow-hidden flex flex-col z-40 font-sans transition-colors ${
        isDraggingImport ? 'ring-4 ring-[#0b57d0] ring-inset bg-blue-50/40 dark:bg-blue-950/20' : ''
      }`}
      onDragOver={handleImportDragOver}
      onDragLeave={handleImportDragLeave}
      onDrop={handleImportDrop}
    >
      {/* Visual Drop Overlay */}
      {isDraggingImport && (
        <div className="absolute inset-0 z-50 bg-[#0b57d0]/10 backdrop-blur-[2px] flex items-center justify-center pointer-events-none p-4">
          <div className="px-6 py-4 rounded-2xl bg-white dark:bg-[#1e2024] shadow-2xl border-2 border-dashed border-[#0b57d0] flex items-center gap-3 animate-bounce">
            <Upload className="w-8 h-8 text-[#0b57d0] dark:text-[#a8c7fa] rotate-180" />
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white m-0">Drop .txt or .json test file to Import</p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 m-0">Loads directly into editor & library</p>
            </div>
          </div>
        </div>
      )}
      
      {/* Hidden File Input for Direct Storage Import accepting .txt and .json files */}
      <input
        type="file"
        ref={fileInputRef}
        accept=".txt,.json,text/plain,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            handleFileUpload(file);
            e.target.value = '';
          }
        }}
      />

      {/* TOP HEADER (Card background removed to match main body background) */}
      <header className="bg-transparent px-1 sm:px-2 pt-1 pb-2 flex flex-col gap-2 shrink-0 mb-2 z-30 border-0 ring-0 shadow-none">
        
        {/* ROW 1: Back Array + Test Creator Studio Title (Left) + Split | Canva | Editor Switcher (Right) */}
        <div className="flex items-center justify-between gap-2 w-full">
          {/* Left: Back Array Button + Test Creator Studio Title */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              id="test-editor-back-btn"
              onClick={onCancel}
              title="Back to Tests"
              className="p-1 -ml-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[#1f1f1f] dark:text-[#e3e3e3] border-none border-0 bg-transparent shadow-none flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
            </button>
            <span className="text-[17px] font-bold text-[#1f1f1f] dark:text-[#e3e3e3] tracking-tight">
              Test Creator Studio
            </span>
          </div>

          {/* Right: Split | Canva | Editor Segmented Switcher */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Split | Canva | Editor Segmented Switcher (Clean White Pill) */}
            <div className="flex items-center bg-white dark:bg-[#1e2024] p-1 rounded-full text-xs font-bold shrink-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] border-0">
              <button
                type="button"
                id="test-editor-mode-split-btn"
                onClick={() => {
                  setLayoutMode('split');
                }}
                className={`hidden lg:flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer ${
                  isDesktop && layoutMode === 'split'
                    ? 'bg-[#0b57d0] text-white shadow-2xs font-bold' 
                    : 'text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] font-bold'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                <span>Split</span>
              </button>
              <button
                type="button"
                id="test-editor-mode-canvas-btn"
                onClick={() => {
                  if (isDesktop) {
                    setLayoutMode('canvas');
                  } else {
                    setMobileTab('canvas');
                  }
                }}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer ${
                  (isDesktop ? layoutMode === 'canvas' : mobileTab === 'canvas')
                    ? 'bg-[#0b57d0] text-white shadow-2xs font-bold' 
                    : 'text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] font-bold'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Canva</span>
              </button>
              <button
                type="button"
                id="test-editor-mode-editor-btn"
                onClick={() => {
                  if (isDesktop) {
                    setLayoutMode('editor');
                  } else {
                    setMobileTab('editor');
                  }
                }}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer ${
                  (isDesktop ? layoutMode === 'editor' : mobileTab === 'editor')
                    ? 'bg-[#0b57d0] text-white shadow-2xs font-bold' 
                    : 'text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] font-bold'
                }`}
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>Editor</span>
              </button>
            </div>
          </div>
        </div>

        {/* UNIFIED COMMAND & ASSESSMENT CONTROL CARD */}
        <div className="bg-white dark:bg-[#1e2024] px-3 sm:px-4 py-2 sm:py-2.5 rounded-[24px] flex flex-col gap-2 shrink-0 z-20 border-0 ring-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] w-full">
          {/* TOP SECTION: ACTION BUTTONS (Hidden on mobile, fluid row on desktop) */}
          <div className="hidden sm:flex sm:flex-wrap sm:items-center gap-1 sm:gap-1.5 w-full">
          {/* Custom Test Button */}
          <button
            type="button"
            id="test-editor-action-custom-test-btn"
            onClick={() => {
              if (onOpenCustomPanel) {
                onOpenCustomPanel();
              }
            }}
            className="w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap"
            title="Open Custom Test Generator"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>Custom Test</span>
          </button>

          {/* Edit with AI Button */}
          <button
            type="button"
            id="test-editor-action-edit-with-ai-btn"
            onClick={() => {
              const nextState = !isAiPromptOpen;
              setIsAiPromptOpen(nextState);
              if (nextState) {
                setTimeout(() => aiPromptInputRef.current?.focus(), 150);
              }
            }}
            className={`w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap ${
              isAiPromptOpen
                ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff]'
                : 'hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3]'
            }`}
            title="Prompt Gemini AI to edit, format, or enhance this assessment"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>Edit with AI</span>
          </button>

          {/* Prompt Option Button (Opens Agent Prompt Builder & Copy Prompt Dialog) */}
          <button
            type="button"
            id="test-editor-action-copy-ai-prompt-btn"
            onClick={() => setIsPromptDialogOpen(true)}
            className={`w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap ${
              isPromptDialogOpen
                ? 'bg-[#d3e3fd] text-[#041e49] dark:bg-[#004a77] dark:text-[#c2e7ff]'
                : 'hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3]'
            }`}
            title="Open AI Agent Prompt Builder & Copy Prompt for question generation"
          >
            <FileText className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>Prompt</span>
          </button>

          {/* Export (.txt) Button */}
          <button
            type="button"
            id="test-editor-action-export-json-btn"
            onClick={() => handleExportCurrentTest('txt')}
            className="w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap"
            title="Export current test as plain text (.txt) file"
          >
            <Download className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>Export (.txt)</span>
          </button>

          {/* Import Button with Drag & Drop */}
          <button
            type="button"
            id="test-editor-action-import-json-btn"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={handleImportDragOver}
            onDragLeave={handleImportDragLeave}
            onDrop={handleImportDrop}
            className={`w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap ${
              isDraggingImport ? 'ring-2 ring-[#0b57d0] bg-blue-50 dark:bg-blue-950/40' : ''
            }`}
            title="Import JSON assessment file (Click or Drag & Drop)"
          >
            <Upload className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] rotate-180 shrink-0" />
            <span>Import</span>
          </button>

          {/* New Template Button */}
          <button
            type="button"
            id="test-editor-action-create-new-test-btn"
            onClick={handleLoadSampleJsonInEditor}
            className="w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap"
            title="Load New Test Template in Editor"
          >
            <Plus className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>New Template</span>
          </button>

          {/* History Button (Equal space on mobile, right-aligned on desktop) */}
          <button
            type="button"
            id="test-editor-action-test-history-btn"
            onClick={handleOpenHistoryDrawer}
            className="w-full sm:w-auto flex items-center justify-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1.5 rounded-full hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer active:scale-95 whitespace-nowrap sm:ml-auto"
            title="Open Test History and Saved Assessments"
          >
            <History className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>History</span>
            {allTests.length > 0 && (
              <span className="text-[10px] px-1.5 py-0.2 bg-[#0b57d0] text-white rounded-full font-bold shadow-xs">
                {allTests.length}
              </span>
            )}
          </button>
          </div>

          {/* BOTTOM SECTION: CURRENT TEST TITLE WITH PARAMETERS DROPDOWN & SHORT "SAVE" BUTTON WITH UNDO/REDO */}
          <div className="flex items-center justify-between gap-2 sm:gap-3 w-full">
{/* Title with dropdown for test settings (flex-1 and min-w-0 ensures graceful truncation without overlapping buttons) */}
        <div className="relative flex-1 min-w-0 pr-1" ref={titleSettingsMenuRef}>
          <button
            type="button"
            onClick={() => setIsTitleSettingsMenuOpen(!isTitleSettingsMenuOpen)}
            className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-bold text-slate-900 dark:text-zinc-100 group hover:text-[#0b57d0] dark:hover:text-[#a8c7fa] transition-colors cursor-pointer text-left w-full max-w-full"
          >
            <BookOpen className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span className="truncate flex-1 min-w-0">{title}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          {isTitleSettingsMenuOpen && (
            <div className="absolute left-0 top-full mt-2 w-72 max-w-[calc(100vw-32px)] bg-white dark:bg-[#1e2024] rounded-[24px] shadow-[0_4px_16px_rgba(0,0,0,0.12)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-3 z-50 border-0 ring-0 animate-in fade-in zoom-in-95 duration-100">
              <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-slate-200 dark:border-zinc-800/60 text-xs font-bold text-slate-700 dark:text-zinc-300">
                <span>Assessment Properties</span>
                <button type="button" onClick={() => setIsTitleSettingsMenuOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-[#c4c4cc] cursor-pointer"><X className="w-3.5 h-3.5" /></button>
              </div>
              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-0.5">Test Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      syncStateToJson(e.target.value, topic, timeLimitMinutes);
                    }}
                    className="w-full px-2.5 py-1.5 bg-slate-100 dark:bg-[#222634] text-slate-900 dark:text-zinc-100 rounded-xl font-medium outline-none border-0 ring-0 focus:ring-2 focus:ring-[#0b57d0]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-0.5">Topic</label>
                  <select
                    id="test-editor-topic-select"
                    value={isCustomTopicActive ? '__CUSTOM__' : topic}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__CUSTOM__') {
                        setIsCustomTopicActive(true);
                        const initialCustom = DEFAULT_TOPICS.some(dt => dt.toLowerCase() === topic.toLowerCase()) ? '' : topic;
                        setCustomTopicInput(initialCustom);
                        const effective = initialCustom.trim() || 'Custom Topic';
                        setTopic(effective);
                        syncStateToJson(title, effective, timeLimitMinutes);
                      } else {
                        setIsCustomTopicActive(false);
                        setTopic(val);
                        syncStateToJson(title, val, timeLimitMinutes);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 bg-slate-100 dark:bg-[#222634] text-slate-900 dark:text-zinc-100 rounded-xl font-medium outline-none border-0 ring-0 focus:ring-2 focus:ring-[#0b57d0]"
                  >
                    <option value="__CUSTOM__" className="bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold">
                      + Custom Topic...
                    </option>
                    <optgroup label="Standard Topics" className="bg-[#f8fafc] dark:bg-[#21222e] text-slate-900 dark:text-zinc-100 font-bold">
                      {DEFAULT_TOPICS.map((t) => (
                        <option key={t} value={t} className="bg-[#f8fafc] dark:bg-[#21222e] text-slate-900 dark:text-zinc-100 font-normal">
                          {t}
                        </option>
                      ))}
                    </optgroup>
                    {customTopicsList.length > 0 && (
                      <optgroup label="Custom Topics" className="bg-[#f8fafc] dark:bg-[#21222e] text-slate-900 dark:text-zinc-100 font-bold">
                        {customTopicsList.map((t) => (
                          <option key={t} value={t} className="bg-[#f8fafc] dark:bg-[#21222e] text-slate-900 dark:text-zinc-100 font-normal">
                            {t}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>

                  {/* Inline Custom Topic Input */}
                  {isCustomTopicActive && (
                    <div className="mt-1.5 animate-in fade-in slide-in-from-top-1 duration-150">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400">
                          Custom Topic Name
                        </span>
                        <span className="text-[9px] text-slate-400">e.g. Topology, Number Theory</span>
                      </div>
                      <input
                        id="test-editor-custom-topic-input"
                        type="text"
                        value={customTopicInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomTopicInput(val);
                          const effective = val.trim() || 'Custom Topic';
                          setTopic(effective);
                          syncStateToJson(title, effective, timeLimitMinutes);
                        }}
                        onBlur={() => {
                          if (customTopicInput.trim()) {
                            saveCustomTopic(customTopicInput.trim());
                          }
                        }}
                        placeholder="Enter custom topic name..."
                        className="w-full px-2.5 py-1.5 bg-blue-50/60 dark:bg-blue-950/30 text-slate-900 dark:text-zinc-100 rounded-xl font-medium outline-none border border-blue-200 dark:border-blue-800 focus:ring-2 focus:ring-[#0b57d0] text-xs placeholder:text-slate-400"
                        autoFocus
                      />
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-zinc-400 mb-0.5">Time Limit (minutes)</label>
                  <input
                    type="number"
                    min={0}
                    value={timeLimitMinutes}
                    onChange={(e) => {
                      const mins = Number(e.target.value);
                      setTimeLimitMinutes(mins);
                      syncStateToJson(title, topic, mins);
                    }}
                    className="w-full px-2.5 py-1.5 bg-slate-100 dark:bg-[#222634] text-slate-900 dark:text-zinc-100 rounded-xl font-medium outline-none border-0 ring-0 focus:ring-2 focus:ring-[#0b57d0]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Undo/Redo & Save Buttons (Dedicated shrink-0 container on the right) */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="flex items-center bg-slate-100 dark:bg-[#222634] border-0 ring-0 rounded-full p-0.5 shadow-none">
            <button
              type="button"
              id="test-editor-undo-btn"
              onClick={handleUndo}
              disabled={!canUndo}
              title="Undo (Ctrl+Z)"
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#1d283a] dark:text-zinc-200 hover:bg-[#dedcd6] dark:hover:bg-[#282a39] disabled:opacity-30 cursor-pointer transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              id="test-editor-redo-btn"
              onClick={handleRedo}
              disabled={!canRedo}
              title="Redo (Ctrl+Y)"
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#1d283a] dark:text-zinc-200 hover:bg-[#dedcd6] dark:hover:bg-[#282a39] disabled:opacity-30 cursor-pointer transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            id="test-editor-strip-save-btn"
            onClick={handleRequestSave}
            className="flex items-center gap-1.5 px-3.5 sm:px-4 py-1.5 bg-[#0b57d0] hover:bg-[#0842a0] active:scale-95 text-white text-xs font-bold rounded-full transition-[transform,opacity,background-color,color] cursor-pointer shrink-0 shadow-2xs"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save</span>
          </button>

          {/* Option Menu Button with Vertical Dots (Far right side of this strip) */}
          <div className="relative shrink-0" ref={actionsMenuRef}>
            <button
              type="button"
              id="test-editor-actions-menu-btn"
              onClick={() => setIsActionsMenuOpen(!isActionsMenuOpen)}
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-[#1d283a] dark:text-zinc-200 bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] active:scale-95 cursor-pointer transition-[transform,opacity,background-color,color] ${
                isActionsMenuOpen ? 'ring-2 ring-[#0b57d0] text-[#0b57d0] dark:text-[#a8c7fa]' : ''
              }`}
              title="More Options"
              aria-label="More Options"
            >
              <MoreVertical className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            {isActionsMenuOpen && (
              <div className="absolute right-0 top-full mt-2 w-52 sm:w-56 bg-white dark:bg-[#1e2024] rounded-2xl shadow-[0_4px_20px_rgba(0,0,0,0.15)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-1.5 z-50 border border-slate-100 dark:border-zinc-800/80 flex flex-col gap-0.5 animate-in fade-in zoom-in-95 duration-100">
                {/* Custom Test */}
                <button
                  type="button"
                  id="test-editor-menu-custom-test-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    if (onOpenCustomPanel) {
                      onOpenCustomPanel();
                    }
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer text-left"
                >
                  <Sparkles className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span>Custom Test</span>
                </button>

                {/* Edit with AI */}
                <button
                  type="button"
                  id="test-editor-menu-edit-with-ai-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    const nextState = !isAiPromptOpen;
                    setIsAiPromptOpen(nextState);
                    if (nextState) {
                      setTimeout(() => aiPromptInputRef.current?.focus(), 150);
                    }
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer text-left ${
                    isAiPromptOpen 
                      ? 'bg-blue-50 text-[#0b57d0] dark:bg-blue-950/40 dark:text-[#a8c7fa]' 
                      : 'hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200'
                  }`}
                >
                  <Sparkles className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span>Edit with AI</span>
                </button>

                {/* Prompt Option (Opens AI Agent Prompt Builder & Copy Prompt Dialog) */}
                <button
                  type="button"
                  id="test-editor-menu-copy-ai-prompt-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    setIsPromptDialogOpen(true);
                  }}
                  className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2.5">
                    <FileText className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    <span>Prompt</span>
                  </div>
                  <span className="text-[10px] font-bold text-[#0b57d0] dark:text-[#a8c7fa] bg-[#d3e3fd]/60 dark:bg-[#004a77]/50 px-2 py-0.5 rounded-full">
                    Copy
                  </span>
                </button>

                {/* Export (.txt) */}
                <button
                  type="button"
                  id="test-editor-menu-export-txt-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    handleExportCurrentTest('txt');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer text-left"
                >
                  <Download className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span>Export (.txt)</span>
                </button>

                {/* Import */}
                <button
                  type="button"
                  id="test-editor-menu-import-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer text-left"
                >
                  <Upload className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] rotate-180 shrink-0" />
                  <span>Import</span>
                </button>

                {/* New Template */}
                <button
                  type="button"
                  id="test-editor-menu-new-template-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    handleLoadSampleJsonInEditor();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer text-left"
                >
                  <Plus className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span>New Template</span>
                </button>

                {/* History */}
                <button
                  type="button"
                  id="test-editor-menu-history-btn"
                  onClick={() => {
                    setIsActionsMenuOpen(false);
                    handleOpenHistoryDrawer();
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2.5">
                    <History className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    <span>History</span>
                  </div>
                  {allTests.length > 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 bg-[#0b57d0] text-white rounded-full font-bold shadow-xs">
                      {allTests.length}
                    </span>
                  )}
                </button>
              </div>
            )}
          </div>
          </div>
        </div>
        </div>
      </header>

{/* Success Notice */}
      {saveSuccessNotice && (
        <div className="p-2.5 rounded-2xl bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center justify-between shrink-0 mb-2 animate-in fade-in duration-150">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
            <span>{saveSuccessNotice}</span>
          </div>
          <button type="button" onClick={() => setSaveSuccessNotice('')} className="font-bold px-2 py-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-[#c4c4cc] cursor-pointer">×</button>
        </div>
      )}

      {/* Error Notice */}
      {errorMessage && (
        <div className="p-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-between shrink-0 mb-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button type="button" onClick={() => setErrorMessage('')} className="font-bold px-2 py-0.5">×</button>
        </div>
      )}

      {/* MAIN WORKSPACE */}
      <div 
        id="split-editor-container" 
        className={`flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative w-full ${
          isDesktop && layoutMode === 'split'
            ? 'bg-white dark:bg-[#1e2024] rounded-[24px] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] gap-0'
            : 'gap-3 lg:gap-4'
        }`}
      >
        {/* LEFT COLUMN / MOBILE CANVAS PREVIEW */}
        {((isDesktop && layoutMode !== 'editor') || (!isDesktop && mobileTab === 'canvas')) && (
          <div 
            className={`flex flex-col justify-between overflow-hidden ${isResizingActive ? '' : 'transition-[transform,opacity,background-color,color] '}min-w-0 relative p-3 sm:p-4 lg:p-5 ${
              isDesktop && layoutMode === 'split'
                ? 'h-full shrink-0 bg-transparent'
                : 'w-full flex-1 h-full bg-white dark:bg-[#1e2024] rounded-[24px] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]'
            }`}
            style={
              isDesktop && layoutMode === 'split'
                ? { width: `calc(${leftWidthPercent}% - 8px)` }
                : undefined
            }
          >
            <div className="flex items-center justify-between pb-2 sm:pb-2.5 shrink-0 gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[#0b57d0] animate-pulse shrink-0" />
                <h3 className="font-semibold text-xs sm:text-sm text-slate-900 dark:text-zinc-100 truncate">
                  Live Preview
                </h3>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {/* Jump to Question Dropdown */}
                <div className="relative" ref={jumpMenuRef}>
                  <button
                    type="button"
                    onClick={() => setIsJumpMenuOpen(!isJumpMenuOpen)}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-200 text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Compass className="w-3 h-3 text-[#0b57d0] dark:text-[#a8c7fa]" />
                    <span>{currentQIndex + 1}/{questions.length}</span>
                    {questions.some((q) => (q as any)?._hasSyntaxError) && (
                      <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" title="Question with syntax error needs review" />
                    )}
                    <ChevronDown className="w-2.5 h-2.5 text-slate-400" />
                  </button>

                  {isJumpMenuOpen && (
                    <div className="absolute left-0 top-full mt-1.5 w-64 bg-white dark:bg-[#21222e] text-slate-900 dark:text-zinc-100 rounded-2xl shadow-xl p-3 z-50 animate-in fade-in zoom-in-95 duration-100 border-0 ring-0">
                      <div className="px-1 pb-1.5 mb-1.5 border-b border-[#e5e2db] dark:border-zinc-800/60 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                        Jump to Question
                      </div>
                      <div className="grid grid-cols-5 gap-1.5 max-h-48 overflow-y-auto p-1">
                        {questions.map((qItem, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              if (cardMode === 'code') {
                                handleUpdateQuestionCode();
                              }
                              setCurrentQIndex(idx);
                              setIsJumpMenuOpen(false);
                              if (cardMode === 'code' && questions[idx]) {
                                setQuestionCodeDraft(formatQuestionToText(questions[idx], idx));
                              }
                            }}
                            className={`h-8 rounded-xl font-bold text-xs flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer relative ${
                              currentQIndex === idx 
                                ? 'bg-[#0b57d0] text-white' 
                                : (qItem as any)?._hasSyntaxError
                                ? 'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700'
                                : 'bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-200'
                            }`}
                          >
                            {idx + 1}
                            {(qItem as any)?._hasSyntaxError && (
                              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-500 rounded-full ring-2 ring-white dark:ring-zinc-900" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* View Mode Switcher: Paper Studio vs Card View vs Code */}
                <div className="flex items-center bg-slate-100 dark:bg-[#222634] p-0.5 rounded-full text-xs font-bold shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (cardMode === 'code') {
                        handleUpdateQuestionCode();
                      }
                      setCardMode('rendered');
                    }}
                    className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] font-bold transition-[transform,opacity,background-color,color] cursor-pointer flex items-center gap-1 ${
                      cardMode === 'rendered'
                        ? 'bg-[#0b57d0] text-white shadow-2xs'
                        : 'text-slate-700 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Single Question Interactive Card View"
                  >
                    <Eye className="w-3 h-3" />
                    <span className="hidden sm:inline">Card</span>
                    <span className="sm:hidden">Card</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (cardMode === 'code') {
                        handleUpdateQuestionCode();
                      }
                      setCardMode('paper');
                    }}
                    className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] font-bold transition-[transform,opacity,background-color,color] cursor-pointer flex items-center gap-1 ${
                      cardMode === 'paper'
                        ? 'bg-[#0b57d0] text-white shadow-2xs'
                        : 'text-slate-700 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Interactive A4 Question Paper Layout Studio"
                  >
                    <Sliders className="w-3 h-3" />
                    <span className="hidden sm:inline">Paper</span>
                    <span className="sm:hidden">Paper</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (currentQuestion) {
                        setQuestionCodeDraft(formatQuestionToText(currentQuestion, currentQIndex));
                      }
                      setCardMode('code');
                    }}
                    className={`px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-full text-[11px] font-bold transition-[transform,opacity,background-color,color] cursor-pointer flex items-center gap-1 ${
                      cardMode === 'code'
                        ? 'bg-[#0b57d0] text-white shadow-2xs'
                        : 'text-slate-700 dark:text-zinc-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                    title="Edit clean question text code for active question"
                  >
                    <Code2 className="w-3 h-3" />
                    <span className="hidden sm:inline">Code</span>
                    <span className="sm:hidden">Code</span>
                  </button>
                </div>
              </div>
            </div>


            <div 
              className="flex-1 min-h-0 overflow-y-auto py-1.5 px-0.5 sm:px-1.5 w-full transition-opacity duration-100 flex flex-col items-center"
              style={{ zoom: `${zoomProportion}%` }}
            >
              {questions.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-400">
                  <BookOpen className="w-12 h-12 text-slate-300 mb-2" />
                  <p className="text-sm font-semibold">No questions found.</p>
                </div>
              ) : cardMode === 'paper' ? (
                <div className="w-full flex justify-center py-2">
                  <OmrQuestionPaper
                    test={currentPaperTest}
                    hideHeaderContainer={true}
                    isEditableLayout={true}
                    onUpdateQuestionLayout={handleUpdateQuestionLayout}
                    onResetAllLayouts={handleResetAllLayouts}
                    layoutDensity={layoutDensity}
                    setLayoutDensity={setLayoutDensity}
                    showBadges={showBadges}
                    setShowBadges={setShowBadges}
                    hideInlineDock={true}
                  />
                </div>
              ) : cardMode === 'rendered' ? (
                <div className="w-full max-w-full mx-auto pb-2">
                  <div 
                    id={`studio-preview-question-card-${currentQIndex}`}
                    className="bg-transparent border-0 ring-0 shadow-none px-1 sm:px-2 py-1.5 sm:py-2 relative space-y-3.5 max-w-full w-full"
                  >
                    {(currentQuestion as any)?._hasSyntaxError && (
                      <div className="p-3 mb-3 rounded-2xl bg-amber-50 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-700/80 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5 shadow-xs">
                        <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <span className="font-bold block text-[13px] text-amber-900 dark:text-amber-200">
                            {(currentQuestion as any)._errorMessage || `Error in Question ${currentQIndex + 1}`}
                          </span>
                          <p className="mt-0.5 text-[11.5px] leading-relaxed text-amber-800 dark:text-amber-300/90">
                            Other questions were imported successfully. You can edit this question text and options below to repair it.
                          </p>
                        </div>
                      </div>
                    )}

                    {previewDiagnostics.length > 0 && (
                      <div
                        id={`studio-preview-engine-diagnostics-${currentQIndex}`}
                        className={`p-3 mb-3 rounded-2xl text-xs flex items-start gap-2.5 shadow-xs border ${
                          previewDiagnostics.some((d) => d.severity === 'error')
                            ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-700/80 text-rose-900 dark:text-rose-200'
                            : 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700/80 text-amber-900 dark:text-amber-200'
                        }`}
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0 space-y-1">
                          <span className="font-bold block text-[12.5px]">
                            Math Engine Compatibility Check ({previewDiagnostics.length})
                          </span>
                          <ul className="list-disc pl-4 space-y-0.5 text-[11.5px] leading-relaxed">
                            {previewDiagnostics.map((diag, dIdx) => (
                              <li key={dIdx}>{diag.message}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    )}

                    {/* Question Statement */}
                    <div className="text-slate-900 dark:text-zinc-100 text-[18px] sm:text-[19px] font-medium leading-relaxed max-w-full">
                      <div className="flex items-start gap-1 sm:gap-1.5 max-w-full">
                        <span className="font-bold shrink-0 text-[18px] sm:text-[19px] pt-0.5 select-none text-[#0b57d0] dark:text-[#a8c7fa]">
                          {currentQIndex + 1}.
                        </span>
                        <div className="flex-1 min-w-0 max-w-full text-[18px] sm:text-[19px] font-medium leading-relaxed overflow-x-auto overflow-y-hidden">
                          <MathRenderer content={previewQuestion.text} />
                        </div>
                      </div>

                      {/* Question Diagrams with Editor Resizing & Crop */}
                      {(() => {
                        const diagrams: { url: string; width?: number; index?: number }[] = [];
                        
                        // Legacy single diagram
                        if (currentQuestion.imageUrl || (currentQuestion as any).paperLayout?.imageUrl) {
                          diagrams.push({
                            url: currentQuestion.imageUrl || (currentQuestion as any).paperLayout?.imageUrl,
                            width: currentQuestion.imageWidth || (currentQuestion as any).paperLayout?.imageWidth,
                          });
                        }
                        
                        // Extra diagrams
                        if (Array.isArray(currentQuestion.imageUrls)) {
                          currentQuestion.imageUrls.forEach((url, i) => {
                            if (url) {
                              diagrams.push({
                                url,
                                width: currentQuestion.imageWidths?.[i],
                                index: i,
                              });
                            }
                          });
                        }

                        if (diagrams.length === 0) return null;

                        return (
                          <div className={diagrams.length > 1 ? "flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-4 sm:gap-6 my-3" : "space-y-4 my-3"}>
                            {diagrams.map((diag, dIdx) => (
                              <div key={dIdx} className="relative group flex flex-col items-center">
                                <EditorDiagramResizable
                                  imageUrl={diag.url}
                                  alt={`Question ${currentQIndex + 1} Diagram ${dIdx + 1}`}
                                  width={diag.width}
                                  onChangeWidth={(w) => handleUpdateImageWidth(w, diag.index)}
                                  onChangeDiagram={() => handleOpenQuestionDiagram(diag.index)}
                                  onRemoveDiagram={() => handleApplyDiagram(undefined, diag.index)}
                                  onApplyCrop={(url) => handleApplyDiagram(url, diag.index)}
                                />
                                {diagrams.length > 1 && (
                                  <div className="absolute top-2 left-2 bg-black/60 text-white text-[10px] font-bold px-2 py-0.5 rounded-full select-none opacity-80 backdrop-blur-sm pointer-events-none">
                                    Diagram {dIdx + 1}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      })()}

                      <div className="mt-2.5 flex justify-start gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleOpenQuestionDiagram(undefined, (currentQuestion.imageUrl || (currentQuestion as any).paperLayout?.imageUrl) ? true : false)}
                          className="text-xs px-3.5 py-1.5 rounded-full bg-[#d3e3fd]/60 hover:bg-[#d3e3fd] dark:bg-[#004a77]/50 dark:hover:bg-[#004a77]/80 text-[#0b57d0] dark:text-[#c2e7ff] border-0 ring-0 shadow-xs flex items-center gap-1.5 transition-[transform,opacity,background-color,color] cursor-pointer font-bold"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>
                            {(currentQuestion.imageUrl || (currentQuestion as any).paperLayout?.imageUrl) 
                              ? '+ Attach Another Question Diagram' 
                              : '+ Attach Question Diagram'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* MCQ Options */}
                    {isMcqQuestion(currentQuestion) && currentQuestion.options && currentQuestion.options.length > 0 && (
                      <div className="space-y-3 pt-1 max-w-full">
                        {currentQuestion.options.map((opt, optIdx) => {
                          const letter = String.fromCharCode(65 + optIdx);
                          const isCorrect = checkIsOptionCorrect(opt, optIdx, currentQuestion);
                          const optImage = currentQuestion.optionImages?.[optIdx];

                          return (
                            <div key={optIdx} className="space-y-2">
                              <div
                                onClick={() => handleSelectCorrectOption(optIdx)}
                                className={`w-full max-w-full box-border text-left px-3.5 py-2.5 sm:px-4 sm:py-3 min-h-[44px] rounded-[20px] transition-[transform,opacity,background-color,color] duration-100 active:scale-[0.99] flex items-start gap-2.5 sm:gap-3 cursor-pointer select-none ${
                                  isCorrect 
                                    ? 'bg-[#d3e3fd]/60 dark:bg-[#004a77]/50 text-[#041e49] dark:text-[#c2e7ff] font-bold ring-2 ring-[#0b57d0] dark:ring-[#a8c7fa] shadow-xs' 
                                    : 'bg-white dark:bg-[#1e2024] text-[#1f1f1f] dark:text-[#e3e3e3] font-medium ring-1 ring-[#0b57d0]/25 dark:ring-[#a8c7fa]/30 hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] shadow-xs'
                                }`}
                                title={`Click to set option ${letter} as correct answer`}
                              >
                                <div className={`w-7 h-7 sm:w-7.5 sm:h-7.5 rounded-full flex items-center justify-center shrink-0 font-extrabold text-xs sm:text-xs mt-0.5 transition-none ${
                                  isCorrect 
                                    ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] font-black ring-2 ring-[#0b57d0] dark:ring-[#a8c7fa]' 
                                    : 'bg-white dark:bg-[#1e2024] text-[#1f1f1f] dark:text-[#e3e3e3] ring-1 ring-[#0b57d0]/35 dark:ring-[#a8c7fa]/40'
                                }`}>
                                  {letter}
                                </div>
                                <div className="flex-1 min-w-0 max-w-full text-[17px] sm:text-[18px] font-medium leading-snug text-slate-900 dark:text-zinc-100 py-0.5">
                                  <MathRenderer content={previewQuestion.options?.[optIdx] ?? opt} />
                                </div>

                                {/* Option Diagram Quick Attach / Edit Button */}
                                <div className="shrink-0 flex items-center gap-1 self-center" onClick={(e) => e.stopPropagation()}>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenOptionDiagram(optIdx)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer ${
                                      optImage
                                        ? 'bg-[#d3e3fd] dark:bg-[#004a77] text-[#0b57d0] dark:text-[#c2e7ff]'
                                        : 'bg-slate-100 hover:bg-slate-200 dark:bg-[#222634] dark:hover:bg-[#282a39] text-slate-600 dark:text-zinc-400'
                                    }`}
                                    title={optImage ? `Option ${letter} has diagram — click to edit` : `Attach diagram to Option ${letter}`}
                                  >
                                    <ImageIcon className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                                    <span className="hidden sm:inline">{optImage ? 'Diagram' : '+ Diagram'}</span>
                                  </button>
                                </div>
                              </div>

                              {/* Option Attached Diagram Resizable and Cropable inline without extra card */}
                              {optImage && (
                                <div className="pl-4 sm:pl-8 max-w-full">
                                  <EditorDiagramResizable
                                    imageUrl={optImage}
                                    alt={`Option ${letter} Diagram`}
                                    width={currentQuestion.optionImageWidths?.[optIdx]}
                                    onChangeWidth={(w) => handleUpdateOptionImageWidth(optIdx, w)}
                                    onChangeDiagram={() => handleOpenOptionDiagram(optIdx)}
                                    onRemoveDiagram={() => handleApplyOptionDiagram(optIdx, undefined)}
                                    onApplyCrop={(croppedUrl) => handleApplyOptionDiagram(optIdx, croppedUrl)}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Numerical Input Box */}
                    {!isMcqQuestion(currentQuestion) && (
                      <div className="space-y-3 p-5 bg-[#f0f4f9] dark:bg-[#141619] border-0 ring-1 ring-[#0b57d0]/20 dark:ring-[#a8c7fa]/25 shadow-xs rounded-2xl">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-700 dark:text-zinc-200 block">
                            Correct Numerical Value:
                          </span>
                          <span className="w-5.5 h-5.5 rounded-full bg-[#0b57d0] text-white flex items-center justify-center font-bold text-xs">✓</span>
                        </div>
                        <div className="text-[18px] sm:text-[19px] font-medium text-slate-900 dark:text-zinc-100">
                          <MathRenderer content={String(previewQuestion.correctAnswer ?? '')} />
                        </div>
                      </div>
                    )}

                    {/* Hint Card */}
                    {currentQuestion.hint && (
                      <div className="p-3.5 sm:p-4 bg-amber-50/80 dark:bg-amber-950/40 rounded-2xl border-0 ring-0 shadow-none text-[18px] sm:text-[19px] font-medium text-amber-950 dark:text-amber-200 space-y-1">
                        <span className="font-bold block text-xs tracking-wider uppercase text-amber-700 dark:text-amber-400">💡 Hint:</span>
                        <div className="pt-0.5 leading-relaxed overflow-x-auto overflow-y-hidden">
                          <MathRenderer content={previewQuestion.hint || ''} />
                        </div>
                      </div>
                    )}

                    {/* Step-by-Step Derivation & Explanation */}
                    {(currentQuestion.explanation || currentQuestion.solution || currentQuestion.explanationImageUrl || (Array.isArray(currentQuestion.explanationImageUrls) && currentQuestion.explanationImageUrls.some(Boolean))) && (
                      <div className="pt-3 mt-2 border-t border-slate-200 dark:border-zinc-800/60 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="font-bold text-[#0b57d0] dark:text-[#a8c7fa] flex items-center gap-2 text-xs sm:text-sm">
                            <div className="w-6 h-6 rounded-full bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/20 flex items-center justify-center shrink-0">
                              <Lightbulb className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                            </div>
                            <span>Step-by-Step Derivation & Explanation:</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleOpenExplanationDiagram(undefined, currentQuestion.explanationImageUrl ? true : false)}
                            className="text-xs px-2.5 py-1 rounded-full bg-[#d3e3fd]/60 hover:bg-[#d3e3fd] dark:bg-[#004a77]/40 text-[#0b57d0] dark:text-[#c2e7ff] border border-dashed border-[#0b57d0]/30 flex items-center gap-1 transition-[transform,opacity,background-color,color] cursor-pointer font-bold"
                            title="Attach a step-by-step diagram or visual proof to this explanation"
                          >
                            <ImageIcon className="w-3 h-3" />
                            <span>
                              {currentQuestion.explanationImageUrl 
                                ? '+ Add Another Solution Diagram' 
                                : '+ Add Solution Diagram'}
                            </span>
                          </button>
                        </div>

                        {currentQuestion.explanation && (
                          <div className="pt-0.5 text-[18px] sm:text-[19px] font-medium leading-relaxed max-w-full overflow-x-auto overflow-y-hidden text-slate-800 dark:text-zinc-200">
                            <MathRenderer content={previewQuestion.explanation || previewQuestion.solution || ''} className="text-slate-700 dark:text-zinc-300 leading-relaxed text-[18px] sm:text-[19px] font-medium" />
                          </div>
                        )}

                        {/* Solution / Explanation Diagrams with Editor Resizing & Crop */}
                        {(() => {
                          const diagrams: { url: string; width?: number; index?: number }[] = [];
                          
                          // Legacy single diagram
                          if (currentQuestion.explanationImageUrl) {
                            diagrams.push({
                              url: currentQuestion.explanationImageUrl,
                              width: currentQuestion.explanationImageWidth,
                            });
                          }
                          
                          // Extra diagrams
                          if (Array.isArray(currentQuestion.explanationImageUrls)) {
                            currentQuestion.explanationImageUrls.forEach((url, i) => {
                              if (url) {
                                diagrams.push({
                                  url,
                                  width: currentQuestion.explanationImageWidths?.[i],
                                  index: i,
                                });
                              }
                            });
                          }

                          if (diagrams.length === 0) return null;

                          return (
                            <div className={diagrams.length > 1 ? "flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-4 sm:gap-6 pt-2" : "space-y-4 pt-2"}>
                              {diagrams.map((diag, dIdx) => (
                                <div key={dIdx} className="relative group flex flex-col items-center">
                                  <EditorDiagramResizable
                                    imageUrl={diag.url}
                                    alt={`Solution Diagram ${dIdx + 1}`}
                                    width={diag.width}
                                    onChangeWidth={(w) => handleUpdateExplanationImageWidth(w, diag.index)}
                                    onChangeDiagram={() => handleOpenExplanationDiagram(diag.index)}
                                    onRemoveDiagram={() => handleApplyExplanationDiagram(undefined, diag.index)}
                                    onApplyCrop={(url) => handleApplyExplanationDiagram(url, diag.index)}
                                  />
                                  {diagrams.length > 1 && (
                                    <div className="absolute top-2 left-2 bg-black/60 text-white text-[10px] font-bold px-2 py-0.5 rounded-full select-none opacity-80 backdrop-blur-sm pointer-events-none">
                                      Solution Diagram {dIdx + 1}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                </div>
            ) : (
              <div className={`flex-1 min-h-0 h-full flex flex-col p-2 sm:p-3 overflow-hidden max-w-5xl mx-auto w-full transition-colors ${
                codeEditorTheme === 'light'
                  ? 'bg-white text-slate-800 rounded-none border-0 shadow-none'
                  : 'bg-[#131316] text-emerald-400 rounded-2xl border-0 shadow-inner'
              }`}>
                  <div className="flex items-center justify-between pb-1.5 mb-1.5 text-xs shrink-0 gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs font-bold ${codeEditorTheme === 'light' ? 'text-slate-700' : 'text-slate-300'}`}>
                        Question code {currentQIndex + 1}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 sm:gap-1.5">
                      {/* 1. Icon-Only Find Button (Left of Copy) */}
                      <button
                        type="button"
                        id="canvas-code-find-btn"
                        onClick={() => {
                          const nextState = !isCodeFindOpen;
                          setIsCodeFindOpen(nextState);
                          if (nextState && codeFindQuery) {
                            handlePerformCodeFind(codeFindQuery);
                          }
                        }}
                        title="Find in question code"
                        aria-label="Find in question code"
                        className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                          isCodeFindOpen
                            ? 'bg-[#0b57d0] text-white shadow-2xs'
                            : codeEditorTheme === 'light'
                              ? 'bg-slate-100 hover:bg-slate-200 text-[#1d283a]'
                              : 'bg-[#272932] hover:bg-[#343744] text-zinc-300'
                        }`}
                      >
                        <Search className="w-3.5 h-3.5" />
                      </button>

                      {/* 2. Icon-Only Copy Button */}
                      <button
                        type="button"
                        onClick={copyQuestionCodeToClipboard}
                        aria-label="Copy question code"
                        className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                          copiedQuestionCode
                            ? 'bg-[#0b57d0] text-white shadow-2xs'
                            : codeEditorTheme === 'light'
                              ? 'bg-slate-100 hover:bg-slate-200 text-[#1d283a] hover:text-[#0b57d0]'
                              : 'bg-[#272932] hover:bg-[#343744] text-zinc-300'
                        }`}
                        title="Copy question code"
                      >
                        {copiedQuestionCode ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>

                      {/* 3. Icon-Only Paste Button */}
                      <button
                        type="button"
                        onClick={handlePasteQuestionCode}
                        aria-label="Paste question code"
                        className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                          isQuestionCodePastedNotice
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : codeEditorTheme === 'light'
                              ? 'bg-slate-100 hover:bg-slate-200 text-[#1d283a] hover:text-[#0b57d0]'
                              : 'bg-[#272932] hover:bg-[#343744] text-zinc-300'
                        }`}
                        title="Paste question code from clipboard"
                      >
                        {isQuestionCodePastedNotice ? (
                          <ClipboardCheck className="w-3.5 h-3.5 text-white" />
                        ) : (
                          <Clipboard className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {/* 4. Theme Toggle Button (White / Dark) */}
                      <button
                        type="button"
                        onClick={handleToggleCodeEditorTheme}
                        title={codeEditorTheme === 'dark' ? 'Switch code editor to White theme' : 'Switch code editor to Dark theme'}
                        aria-label="Toggle code editor theme"
                        className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                          codeEditorTheme === 'light'
                            ? 'bg-slate-100 hover:bg-slate-200 text-[#1d283a] hover:text-[#0b57d0]'
                            : 'bg-[#272932] hover:bg-[#343744] text-zinc-300'
                        }`}
                      >
                        {codeEditorTheme === 'dark' ? (
                          <Sun className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Moon className="w-3.5 h-3.5" />
                        )}
                      </button>

                      {/* 5. Apply & Review Button (Right of Theme Toggle) */}
                      <button
                        type="button"
                        id="test-editor-apply-flipped-code-btn"
                        onClick={() => {
                          const ok = handleUpdateQuestionCode();
                          if (ok) setCardMode('rendered');
                        }}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#0b57d0] hover:bg-[#0842a0] text-white shadow-2xs transition-[transform,opacity,background-color,color] cursor-pointer h-7"
                        title="Apply changes and switch to Card view"
                      >
                        <Check className="w-3 h-3" />
                        <span>Apply</span>
                      </button>
                    </div>
                  </div>

                  {/* Inline Find Toolbar for Canvas Code Review Editor */}
                  {isCodeFindOpen && (
                    <div className={`py-1 px-2.5 mb-1.5 rounded-xl flex items-center justify-between gap-2 shrink-0 animate-in fade-in duration-100 ${
                      codeEditorTheme === 'light'
                        ? 'bg-slate-100 border-0'
                        : 'bg-[#0e0e11] border border-[#272932]'
                    }`}>
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <Search className="w-3 h-3 text-[#0b57d0]" />
                        <input
                          type="text"
                          value={codeFindQuery}
                          onChange={(e) => {
                            setCodeFindQuery(e.target.value);
                            handlePerformCodeFind(e.target.value);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleCodeFindNavigate(e.shiftKey ? 'prev' : 'next');
                            }
                            if (e.key === 'Escape') {
                              setIsCodeFindOpen(false);
                            }
                          }}
                          placeholder="Find in question code..."
                          autoFocus
                          className={`flex-1 bg-transparent text-xs outline-none font-mono ${
                            codeEditorTheme === 'light'
                              ? 'text-slate-900 placeholder-slate-400'
                              : 'text-emerald-300 placeholder-zinc-500'
                          }`}
                        />
                        <span className="text-[10px] font-bold text-zinc-400 shrink-0">
                          {codeFindMatches.length > 0 ? `${codeFindCurrentIdx + 1}/${codeFindMatches.length}` : codeFindQuery ? '0 match' : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCodeFindNavigate('prev')}
                          disabled={codeFindMatches.length === 0}
                          className={`p-1 rounded disabled:opacity-30 cursor-pointer ${
                            codeEditorTheme === 'light' ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-[#343744] text-zinc-300'
                          }`}
                          title="Previous match (Shift+Enter)"
                        >
                          <ChevronUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCodeFindNavigate('next')}
                          disabled={codeFindMatches.length === 0}
                          className={`p-1 rounded disabled:opacity-30 cursor-pointer ${
                            codeEditorTheme === 'light' ? 'hover:bg-slate-200 text-slate-600' : 'hover:bg-[#343744] text-zinc-300'
                          }`}
                          title="Next match (Enter)"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsCodeFindOpen(false)}
                          className={`p-1 rounded cursor-pointer ${
                            codeEditorTheme === 'light' ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-[#343744] text-zinc-400'
                          }`}
                          title="Close find"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}

                  {(currentQuestion as any)?._hasSyntaxError && (
                    <div className="p-3 mb-2 rounded-xl bg-amber-950/80 border border-amber-600/70 text-xs text-amber-200 flex items-start gap-2.5 shrink-0">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <span className="font-bold block text-amber-300">
                          {(currentQuestion as any)._errorMessage || `Syntax error in Question ${currentQIndex + 1}`}
                        </span>
                        <p className="mt-0.5 text-[11px] text-amber-200/90 leading-relaxed">
                          Fix the syntax below. Sequential plain text (Question:, A:, B:, Correct: A) or JSON are both supported.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex-1 min-h-0 relative overflow-hidden w-full">
                    {/* Highlight backdrop layer for Question Code Draft */}
                    {isCodeFindOpen && codeFindQuery && codeFindMatches.length > 0 && (
                      <div
                        ref={codeBackdropRef}
                        aria-hidden="true"
                        className="absolute inset-0 p-2 sm:p-2.5 font-mono text-xs sm:text-[13px] leading-snug whitespace-pre-wrap break-words overflow-hidden pointer-events-none select-none z-0 text-transparent rounded-none border-0"
                      >
                        {renderHighlightedBackdrop(questionCodeDraft, codeFindQuery, codeFindMatches, codeFindCurrentIdx)}
                      </div>
                    )}

                    <textarea
                      ref={codeDraftTextareaRef}
                      value={questionCodeDraft}
                      onChange={(e) => handleCodeDraftChange(e.target.value)}
                      onScroll={(e) => {
                        if (codeBackdropRef.current) {
                          codeBackdropRef.current.scrollTop = e.currentTarget.scrollTop;
                          codeBackdropRef.current.scrollLeft = e.currentTarget.scrollLeft;
                        }
                      }}
                      className={`relative z-10 w-full h-full p-2 sm:p-2.5 font-mono text-xs sm:text-[13px] leading-snug rounded-none border-0 ring-0 focus:ring-0 focus:outline-none outline-none resize-none overflow-y-auto transition-colors ${
                        codeEditorTheme === 'light'
                          ? isCodeFindOpen && codeFindQuery && codeFindMatches.length > 0
                            ? 'bg-white/90 text-slate-800'
                            : 'bg-white text-slate-800'
                          : isCodeFindOpen && codeFindQuery && codeFindMatches.length > 0
                            ? 'bg-[#0e0e11]/80 text-emerald-300'
                            : 'bg-[#0e0e11] text-emerald-300'
                      }`}
                      spellCheck={false}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Optimized Question Navigation & Management Bar */}
            <div className="pt-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
              {/* Left: Previous Question Button */}
              <button
                type="button"
                id="test-editor-nav-prev-btn"
                onClick={() => {
                  if (cardMode === 'code') {
                    handleUpdateQuestionCode();
                  }
                  const newIdx = Math.max(0, currentQIndex - 1);
                  setCurrentQIndex(newIdx);
                  if (cardMode === 'code' && questions[newIdx]) {
                    setQuestionCodeDraft(formatQuestionToText(questions[newIdx], newIdx));
                  }
                }}
                disabled={currentQIndex === 0}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-100 hover:bg-[#dedcd6] dark:bg-[#222634] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-100 disabled:opacity-30 text-xs sm:text-sm font-bold cursor-pointer transition-[transform,opacity,background-color,color] active:scale-95 min-h-[38px]"
                title="Go to previous question"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              {/* Center: Quick Modification Tools (Delete) */}
              <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap justify-center">
                {/* Delete Question Button */}
                <button
                  type="button"
                  id="test-editor-delete-question-btn"
                  onClick={handleDeleteCurrentQuestion}
                  disabled={questions.length <= 1}
                  className="p-2.5 rounded-full bg-transparent hover:bg-rose-50 dark:hover:bg-rose-950/80 text-rose-600 dark:text-rose-400 disabled:opacity-30 text-xs font-bold transition-[transform,opacity,background-color,color] active:scale-95 cursor-pointer"
                  title={questions.length <= 1 ? 'Assessment must have at least 1 question' : 'Delete current question'}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* Right: Next Question Button */}
              <button
                type="button"
                id="test-editor-nav-next-btn"
                onClick={() => {
                  if (cardMode === 'code') {
                    handleUpdateQuestionCode();
                  }
                  const newIdx = Math.min(questions.length - 1, currentQIndex + 1);
                  setCurrentQIndex(newIdx);
                  if (cardMode === 'code' && questions[newIdx]) {
                    setQuestionCodeDraft(formatQuestionToText(questions[newIdx], newIdx));
                  }
                }}
                disabled={currentQIndex >= questions.length - 1}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] disabled:opacity-30 text-white text-xs sm:text-sm font-bold cursor-pointer transition-[transform,opacity,background-color,color] active:scale-95 shadow-2xs min-h-[38px]"
                title="Go to next question"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* RESIZABLE DIVIDER HANDLE */}
        {isDesktop && layoutMode === 'split' && (
          <div
            onPointerDown={handleStartResize}
            onMouseDown={handleStartResize}
            onTouchStart={handleStartResize}
            style={{ touchAction: 'none' }}
            className={`relative z-30 flex w-4 h-full items-center justify-center cursor-col-resize group shrink-0 select-none ${
              isResizingActive ? 'bg-[#0b57d0]/10 dark:bg-[#a8c7fa]/10' : ''
            }`}
            title="Drag to resize columns"
          >
            {/* Expanded invisible touch hit-area for tablet fingers/styli */}
            <div aria-hidden="true" className="absolute inset-y-0 -left-2 -right-2 z-30" style={{ touchAction: 'none' }} />
            <div className={`w-px h-[calc(100%-24px)] transition-colors ${
              isResizingActive
                ? 'bg-[#0b57d0] dark:bg-[#a8c7fa]'
                : 'bg-slate-200/80 dark:bg-zinc-800/80 group-hover:bg-[#0b57d0]/50'
            }`} />
            <div className={`absolute flex items-center justify-center w-4 h-12 rounded-full transition-colors ${
              isResizingActive
                ? 'bg-[#edf2f9] dark:bg-[#282a30]'
                : 'bg-white dark:bg-[#1e2024] group-hover:bg-[#edf2f9] dark:group-hover:bg-[#282a30]'
            }`}>
              <GripVertical className={`w-3.5 h-3.5 ${
                isResizingActive
                  ? 'text-[#0b57d0] dark:text-[#a8c7fa]'
                  : 'text-slate-400 group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa]'
              }`} />
            </div>
          </div>
        )}

        {/* RIGHT COLUMN / MOBILE EDITOR VIEW */}
        {((isDesktop && layoutMode !== 'canvas') || (!isDesktop && mobileTab === 'editor')) && (
          <div 
            className={`flex flex-col justify-between overflow-hidden ${isResizingActive ? '' : 'transition-[transform,opacity,background-color,color] '}min-w-0 p-3 sm:p-4 lg:p-5 ${
              isDesktop && layoutMode === 'split'
                ? 'h-full shrink-0 bg-transparent'
                : 'w-full flex-1 h-full bg-white dark:bg-[#1e2024] rounded-[24px] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]'
            }`}
            style={
              isDesktop && layoutMode === 'split'
                ? { width: `calc(${100 - leftWidthPercent}% - 8px)` }
                : undefined
            }
          >
            {/* JSON Schema Editor Header: Copy, Paste, Find, Format Text, and Theme Toggle */}
            <div className="flex items-center justify-between pb-2 sm:pb-2.5 shrink-0 gap-1.5">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h3 className="font-semibold text-xs sm:text-sm text-slate-900 dark:text-zinc-100 truncate">
                  TestCodeEditor&lt;TXT&gt;
                </h3>
              </div>

              {/* Action Buttons: Copy, Paste, and Search */}
              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {/* 1. Copy Data button */}
                <button
                  type="button"
                  id="test-code-editor-copy-btn"
                  onClick={handleCopyJsonSchema}
                  title="Copy full test code to clipboard"
                  aria-label="Copy test code"
                  className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    copiedJsonSchema
                      ? 'bg-[#0b57d0] text-white shadow-2xs'
                      : 'bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-300 hover:text-[#0b57d0] dark:hover:text-[#a8c7fa]'
                  }`}
                >
                  {copiedJsonSchema ? (
                    <Check className="w-3.5 h-3.5 text-white" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>

                {/* 3. Paste Data button */}
                <button
                  type="button"
                  id="test-code-editor-paste-btn"
                  onClick={handlePasteJsonData}
                  title="Paste test code into editor"
                  aria-label="Paste test code"
                  className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    isJsonPastedNotice
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-300 hover:text-[#0b57d0] dark:hover:text-[#a8c7fa]'
                  }`}
                >
                  {isJsonPastedNotice ? (
                    <ClipboardCheck className="w-3.5 h-3.5 text-white" />
                  ) : (
                    <Clipboard className="w-3.5 h-3.5" />
                  )}
                </button>

                {/* 4. Icon-Only Find Button */}
                <button
                  type="button"
                  id="test-code-editor-find-btn"
                  onClick={() => {
                    const nextState = !isJsonFindOpen;
                    setIsJsonFindOpen(nextState);
                    if (nextState && jsonFindQuery) {
                      handlePerformJsonFind(jsonFindQuery);
                    }
                  }}
                  title="Find in test code"
                  aria-label="Find in test code"
                  className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    isJsonFindOpen 
                      ? 'bg-[#0b57d0] text-white' 
                      : 'bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-300'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                </button>

                {/* 5. Code Editor Background Theme Toggle (White / Dark) */}
                <button
                  type="button"
                  id="test-code-editor-theme-btn"
                  onClick={handleToggleCodeEditorTheme}
                  title={codeEditorTheme === 'dark' ? 'Switch code editor to White theme' : 'Switch code editor to Dark theme'}
                  aria-label="Toggle code editor theme"
                  className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-colors bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] text-[#1d283a] dark:text-zinc-300 hover:text-[#0b57d0] dark:hover:text-[#a8c7fa]"
                >
                  {codeEditorTheme === 'dark' ? (
                    <Sun className="w-3.5 h-3.5 text-amber-500" />
                  ) : (
                    <Moon className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Inline Find Toolbar for JSON Schema Editor */}
            {isJsonFindOpen && (
              <div className="py-2 px-3 my-1.5 rounded-2xl bg-slate-100 dark:bg-[#222634] flex items-center justify-between gap-2 shrink-0 animate-in fade-in duration-100">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <input
                    type="text"
                    value={jsonFindQuery}
                    onChange={(e) => {
                      setJsonFindQuery(e.target.value);
                      handlePerformJsonFind(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleJsonFindNavigate(e.shiftKey ? 'prev' : 'next');
                      }
                      if (e.key === 'Escape') {
                        setIsJsonFindOpen(false);
                      }
                    }}
                    placeholder="Find in JSON schema..."
                    autoFocus
                    className="flex-1 bg-transparent text-xs text-slate-900 dark:text-zinc-100 placeholder-slate-400 dark:placeholder-zinc-500 outline-none font-mono"
                  />
                  <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 shrink-0">
                    {jsonFindMatches.length > 0 ? `${jsonFindCurrentIdx + 1} of ${jsonFindMatches.length}` : jsonFindQuery ? 'No match' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleJsonFindNavigate('prev')}
                    disabled={jsonFindMatches.length === 0}
                    className="p-1 rounded-md hover:bg-[#e6e4dc] dark:hover:bg-[#282a39] text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                    title="Previous match (Shift+Enter)"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleJsonFindNavigate('next')}
                    disabled={jsonFindMatches.length === 0}
                    className="p-1 rounded-md hover:bg-[#e6e4dc] dark:hover:bg-[#282a39] text-slate-600 dark:text-zinc-300 disabled:opacity-30 cursor-pointer"
                    title="Next match (Enter)"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsJsonFindOpen(false)}
                    className="p-1 rounded-md hover:bg-[#e6e4dc] dark:hover:bg-[#282a39] text-slate-500 dark:text-zinc-400 cursor-pointer"
                    title="Close find"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {jsonError && (
              <div className="p-2.5 my-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 text-xs font-semibold shrink-0">
                {jsonError}
              </div>
            )}

            <div className="flex-1 min-h-0 relative pt-1 overflow-hidden w-full">
              {/* Highlight backdrop layer for JSON Schema Textarea */}
              {isJsonFindOpen && jsonFindQuery && jsonFindMatches.length > 0 && (
                <div
                  ref={jsonBackdropRef}
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 top-1 p-3 sm:p-4 font-mono text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap break-words overflow-hidden pointer-events-none select-none z-0 text-transparent rounded-none"
                >
                  {renderHighlightedBackdrop(jsonText, jsonFindQuery, jsonFindMatches, jsonFindCurrentIdx)}
                </div>
              )}

              <textarea
                ref={jsonTextareaRef}
                value={jsonText}
                onChange={handleJsonChange}
                onScroll={(e) => {
                  if (jsonBackdropRef.current) {
                    jsonBackdropRef.current.scrollTop = e.currentTarget.scrollTop;
                    jsonBackdropRef.current.scrollLeft = e.currentTarget.scrollLeft;
                  }
                }}
                className={`relative z-10 w-full h-full p-3 sm:p-4 font-mono text-xs sm:text-[13px] leading-relaxed rounded-none border-0 ring-0 focus:ring-0 focus:outline-none outline-none resize-none overflow-y-auto transition-colors ${
                  codeEditorTheme === 'light'
                    ? isJsonFindOpen && jsonFindQuery && jsonFindMatches.length > 0
                      ? 'bg-white/90 text-slate-800'
                      : 'bg-white text-slate-800'
                    : isJsonFindOpen && jsonFindQuery && jsonFindMatches.length > 0
                      ? 'bg-[#0d1411]/90 dark:bg-[#080d0a]/90 text-emerald-400 dark:text-emerald-300'
                      : 'bg-[#0d1411] dark:bg-[#080d0a] text-emerald-400 dark:text-emerald-300'
                }`}
                spellCheck={false}
              />
            </div>
          </div>
        )}

      {/* AI PROMPT BAR AT VERY BOTTOM OF PAGE (SEPARATE FROM TEST CARD) */}
      {isAiPromptOpen && (
        <div className="px-1 sm:px-6 pb-2 pt-1 shrink-0 w-full max-w-3xl mx-auto">
          <div className="bg-white dark:bg-[#1e2024] px-3.5 sm:px-5 py-3 rounded-[28px] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] animate-in fade-in slide-in-from-bottom-2 duration-150">
            {/* Header: Title + Scope Toggle + Close Button */}
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-bold text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                <span>Prompt Editor</span>
              </span>

              <div className="flex items-center gap-2">
                {/* Scope Selector */}
                <div className="flex items-center bg-slate-100 dark:bg-[#222634] p-0.5 rounded-full text-[11px] font-bold border-0 ring-0 shadow-none">
                  <button
                    type="button"
                    onClick={() => setAiScope('all')}
                    className={`px-2.5 py-0.5 rounded-full border-0 outline-none ring-0 shadow-none transition-colors cursor-pointer ${
                      aiScope === 'all'
                        ? 'bg-[#0b57d0] text-white'
                        : 'text-slate-600 dark:text-zinc-300 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    All ({questions.length} Qs)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiScope('current')}
                    className={`px-2.5 py-0.5 rounded-full border-0 outline-none ring-0 shadow-none transition-colors cursor-pointer ${
                      aiScope === 'current'
                        ? 'bg-[#0b57d0] text-white'
                        : 'text-slate-600 dark:text-zinc-300 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    Q{currentQIndex + 1} Only
                  </button>
                </div>

                {/* Close prompt bar */}
                <button
                  type="button"
                  onClick={() => setIsAiPromptOpen(false)}
                  className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-200 dark:hover:bg-[#282a39] border-0 outline-none ring-0 shadow-none transition-colors cursor-pointer"
                  title="Close AI Prompt Bar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Prompt Input Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleRunAiPrompt();
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1">
                <input
                  ref={aiPromptInputRef}
                  type="text"
                  value={aiPromptText}
                  onChange={(e) => setAiPromptText(e.target.value)}
                  placeholder={
                    aiScope === 'current'
                      ? `e.g. "Fix LaTeX formulas for Q${currentQIndex + 1}", "Make Q${currentQIndex + 1} harder"...`
                      : 'e.g. "Add step-by-step LaTeX explanations to all questions", "Increase difficulty to Hard"...'
                  }
                  disabled={isAiLoading}
                  className="w-full px-3.5 py-2 bg-slate-100 dark:bg-[#13151b] border-0 rounded-full text-xs sm:text-sm text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-0 shadow-none disabled:opacity-60"
                />
              </div>

              <button
                type="submit"
                disabled={!aiPromptText.trim() || isAiLoading}
                className="px-4 py-2 bg-[#0b57d0] hover:bg-[#0842a0] active:scale-95 disabled:opacity-40 disabled:pointer-events-none text-white text-xs sm:text-sm font-bold rounded-full border-0 outline-none ring-0 shadow-none focus:ring-0 transition-[transform,opacity,background-color,color] cursor-pointer shrink-0"
              >
                {isAiLoading ? (
                  <div className="flex items-center gap-1.5">
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Applying...</span>
                  </div>
                ) : (
                  'Apply'
                )}
              </button>
            </form>

            {/* Quick Suggestion Chips at Bottom */}
            <div className="flex items-center gap-1.5 mt-2 overflow-x-auto no-scrollbar py-0.5">
              {[
                { label: `🖼️ Diagram Q${currentQIndex + 1}`, prompt: `Generate and attach a vector mathematical diagram / graph for Question #${currentQIndex + 1}` },
                { label: '➕ Add Question', prompt: 'Add 1 additional high-yield question to the test on this topic.' },
                { label: `🗑️ Delete Q${currentQIndex + 1}`, prompt: `Delete Question #${currentQIndex + 1} from the test.` },
                { label: `✏️ Rewrite Q${currentQIndex + 1}`, prompt: `Rewrite Question #${currentQIndex + 1} with clearer wording and deeper step-by-step explanations.` },
                { label: 'Fix LaTeX Math', prompt: 'Ensure all mathematical expressions use clean, valid LaTeX equations with single dollar signs.' },
                { label: 'Add Explanations', prompt: 'Add detailed step-by-step mathematical proofs and derivations to the explanation of each question.' },
                { label: 'Make Harder', prompt: 'Increase the conceptual depth and analytical difficulty of the questions to Hard exam level.' },
                { label: 'Verify Answers', prompt: 'Carefully verify that every question has accurate options and that the correctAnswer is 100% mathematically correct.' },
              ].map((chip, idx) => (
                <button
                  key={idx}
                  type="button"
                  disabled={isAiLoading}
                  onClick={() => {
                    setAiPromptText(chip.prompt);
                    handleRunAiPrompt(chip.prompt);
                  }}
                  className="px-3 py-1 rounded-full bg-slate-100 dark:bg-[#13151b] hover:bg-blue-50 dark:hover:bg-blue-950/40 text-slate-700 dark:text-zinc-300 hover:text-blue-600 dark:hover:text-blue-400 border-0 outline-none ring-0 shadow-none focus:ring-0 text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* AI Result Notice */}
            {aiNotice && (
              <div className="mt-2 text-xs text-blue-700 dark:text-blue-300 font-semibold flex items-center justify-between bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1.5 rounded-lg">
                <span className="truncate">{aiNotice}</span>
                <button
                  type="button"
                  onClick={handleUndo}
                  className="text-[11px] font-bold underline hover:text-blue-900 dark:hover:text-blue-100 ml-2 cursor-pointer shrink-0"
                >
                  Undo
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      </div>

      {/* SAVED TESTS & TEST HISTORY FULL VIEW OVERLAY */}
      <AnimatePresence>
        {isHistoryDrawerOpen && (
          <motion.div 
            key="test-history-full-view-overlay"
            initial={{ opacity: 0, transform: 'scale3d(0.99, 0.99, 1)' }}
            animate={{ opacity: 1, transform: 'scale3d(1, 1, 1)' }}
            exit={{ opacity: 0, transform: 'scale3d(0.99, 0.99, 1)' }}
            transition={{ duration: 0.12, ease: [0.0, 0.0, 0.2, 1.0] }}
            style={gpuAcceleratedStyle}
            className="fixed inset-0 z-50 bg-white dark:bg-[#0b0c10] text-[#1f1f1f] dark:text-[#e3e3e3] w-full h-full flex flex-col overflow-hidden font-sans" 
            onClick={(e) => e.stopPropagation()}
          >
              {/* Full-View Header (Matching App Header Background #ffffff / #0b0c10 with Safe-Area Inset) */}
              <div className="px-4 py-2.5 sm:px-6 sm:py-3 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.45rem)] md:pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.55rem)] border-0 flex items-center justify-between gap-4 bg-white dark:bg-[#0b0c10] shrink-0 transition-colors duration-200">
                <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsHistoryDrawerOpen(false)}
                    className="p-1.5 -ml-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-800 dark:text-zinc-100 border-none bg-transparent cursor-pointer flex items-center justify-center transition active:scale-95 shrink-0"
                    title="Back to Studio"
                    aria-label="Back to Studio"
                  >
                    <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
                  </button>

                  <div className="min-w-0">
                    <h2 className="font-extrabold text-sm sm:text-lg text-[#1f1f1f] dark:text-[#e3e3e3] tracking-tight truncate leading-tight">
                      Test History
                    </h2>
                    <p className="text-[11px] text-[#5e5e5e] dark:text-[#9aa0a6] truncate hidden xs:block font-medium leading-tight">
                      Manage, search, switch between, export, or delete saved assessment drafts.
                    </p>
                  </div>
                </div>
              </div>

            {/* Compact Top Metrics Row & Search Icon Button (Plain Background, No Lines) */}
            <div className="px-4 sm:px-6 py-2.5 bg-white dark:bg-[#0b0c10] border-0 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar shrink min-w-0 pr-1">
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-[#1e2024] border-0 ring-0 outline-none text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] shrink-0 whitespace-nowrap">
                  <BookOpen className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span>Tests: <strong className="text-[#0b57d0] dark:text-[#a8c7fa] font-black">{allTests.length}</strong></span>
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white dark:bg-[#1e2024] border-0 ring-0 outline-none text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] shrink-0 whitespace-nowrap">
                  <FileCode className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <span>Questions: <strong className="text-[#0b57d0] dark:text-[#a8c7fa] font-black">{allTests.reduce((acc, curr) => acc + (curr.questions?.length || (curr as any).questionCount || 0), 0)}</strong></span>
                </div>
                {title && (
                  <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#d3e3fd]/60 dark:bg-[#004a77]/40 text-[#0b57d0] dark:text-[#a8c7fa] border-0 ring-0 outline-none text-xs font-bold shadow-xs shrink-0 whitespace-nowrap">
                    <Check className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[120px]">Active: {title}</span>
                  </div>
                )}
              </div>

              {/* Icon-Type Search Button (Top Right, Opens Towards Left) */}
              <div className="flex items-center justify-end shrink-0">
                {isHistorySearchOpen || historySearchQuery ? (
                  <div className="flex items-center gap-1.5 bg-white dark:bg-[#1e2024] border-0 ring-0 outline-none px-3 py-1.5 rounded-full shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] animate-in fade-in slide-in-from-right-4 duration-150 w-36 xs:w-48 sm:w-60">
                    <Search className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    <input
                      ref={historySearchInputRef}
                      type="text"
                      value={historySearchQuery}
                      onChange={(e) => setHistorySearchQuery(e.target.value)}
                      placeholder="Search assessments..."
                      className="w-full bg-transparent text-xs font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] placeholder-[#5e5e5e]/70 dark:placeholder-[#9aa0a6]/70 outline-none border-0 ring-0"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (historySearchQuery) {
                          setHistorySearchQuery('');
                        } else {
                          setIsHistorySearchOpen(false);
                        }
                      }}
                      className="p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 text-xs cursor-pointer rounded-full shrink-0 border-0 ring-0"
                      title={historySearchQuery ? "Clear search" : "Close search"}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsHistorySearchOpen(true);
                      setTimeout(() => historySearchInputRef.current?.focus(), 50);
                    }}
                    className="w-8 h-8 rounded-full bg-white dark:bg-[#1e2024] border-0 ring-0 outline-none hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] text-[#1f1f1f] dark:text-[#e3e3e3] flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] shrink-0 active:scale-95"
                    title="Search history"
                  >
                    <Search className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa]" />
                  </button>
                )}
              </div>
            </div>

            {/* Next Row: Small Topic Dropdown (Left) & Sort Pills Shifted Rightwards (Plain Background, No Lines) */}
            <div className="px-3 sm:px-6 py-2 border-0 bg-white dark:bg-[#0b0c10] shrink-0 overflow-visible relative z-30">
              <div className="flex items-center justify-between gap-1.5 sm:gap-2.5 w-full">
                {/* Custom Topic Filter Dropdown */}
                <div className="relative shrink-0" ref={historyTopicDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setIsHistoryTopicDropdownOpen(!isHistoryTopicDropdownOpen)}
                    className="h-8 flex items-center gap-1.5 bg-white dark:bg-[#1e2024] border-0 ring-0 outline-none hover:bg-[#f0f4f9] dark:hover:bg-[#282a30] px-3 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] active:scale-95"
                    title="Filter assessments by topic"
                  >
                    <SlidersHorizontal className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                    <span className="text-[11px] sm:text-xs font-bold text-[#1f1f1f] dark:text-[#e3e3e3] max-w-[90px] xs:max-w-[120px] sm:max-w-[160px] truncate">
                      {historyTopicFilter === 'all'
                        ? `All Topics (${allTests.length})`
                        : `${historyTopicFilter} (${allTests.filter(test => (test.topic || '').toLowerCase() === historyTopicFilter.toLowerCase()).length})`}
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 text-[#1f1f1f] dark:text-[#e3e3e3] transition-transform duration-200 shrink-0 ${isHistoryTopicDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isHistoryTopicDropdownOpen && (
                    <div className="absolute top-full left-0 mt-2 w-64 max-h-60 overflow-y-auto bg-white dark:bg-[#1e2024] rounded-2xl shadow-[0_4px_20px_rgba(0,0,0,0.15)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-1.5 z-50 border border-slate-100 dark:border-zinc-800/80 flex flex-col gap-0.5 animate-in fade-in zoom-in-95 duration-100">
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryTopicFilter('all');
                          setIsHistoryTopicDropdownOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer text-left ${
                          historyTopicFilter === 'all'
                            ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49] font-bold shadow-xs'
                            : 'hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200'
                        }`}
                      >
                        <span>All Topics</span>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                          historyTopicFilter === 'all'
                            ? 'bg-white/20 text-white dark:bg-black/20 dark:text-[#041e49]'
                            : 'bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-zinc-300'
                        }`}>
                          {allTests.length}
                        </span>
                      </button>

                      {allAvailableTopicsList.filter(t => allTests.some(test => (test.topic || '').toLowerCase() === t.toLowerCase())).map((top) => {
                        const count = allTests.filter(test => (test.topic || '').toLowerCase() === top.toLowerCase()).length;
                        const isSelected = historyTopicFilter.toLowerCase() === top.toLowerCase();
                        return (
                          <button
                            key={top}
                            type="button"
                            onClick={() => {
                              setHistoryTopicFilter(top);
                              setIsHistoryTopicDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer text-left ${
                              isSelected
                                ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49] font-bold shadow-xs'
                                : 'hover:bg-slate-100 dark:hover:bg-[#282a30] text-slate-800 dark:text-zinc-200'
                            }`}
                          >
                            <span className="truncate pr-2">{top}</span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold shrink-0 ${
                              isSelected
                                ? 'bg-white/20 text-white dark:bg-black/20 dark:text-[#041e49]'
                                : 'bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-zinc-300'
                            }`}>
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sort Toggle - Shifted Rightwards */}
                <div className="h-8 flex items-center gap-0.5 sm:gap-1 shrink-0 ml-auto bg-white dark:bg-[#1e2024] border-0 ring-0 outline-none p-1 rounded-full text-xs font-semibold shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  <span className="text-[10px] sm:text-[10.5px] text-[#5e5e5e] dark:text-[#9aa0a6] px-1 font-extrabold uppercase tracking-wider hidden xs:inline">Sort:</span>
                  <button
                    type="button"
                    onClick={() => setHistorySortBy('recent')}
                    className={`h-6 px-2 sm:px-3 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer text-[11px] sm:text-xs font-bold ${
                      historySortBy === 'recent' ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] shadow-xs' : 'text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#f0f4f9] dark:hover:bg-[#282a30]'
                    }`}
                  >
                    Recent
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistorySortBy('title')}
                    className={`h-6 px-2 sm:px-3 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer text-[11px] sm:text-xs font-bold ${
                      historySortBy === 'title' ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] shadow-xs' : 'text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#f0f4f9] dark:hover:bg-[#282a30]'
                    }`}
                  >
                    Title
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistorySortBy('questions')}
                    className={`h-6 px-2 sm:px-3 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer text-[11px] sm:text-xs font-bold ${
                      historySortBy === 'questions' ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49] shadow-xs' : 'text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-[#f0f4f9] dark:hover:bg-[#282a30]'
                    }`}
                  >
                    Questions
                  </button>
                </div>
              </div>
            </div>

            {/* Assessment Cards Grid Container (Matching Main Body Color) */}
            <div className="p-4 sm:p-6 pb-28 sm:pb-36 overflow-y-auto flex-1 bg-white dark:bg-[#0b0c10] overscroll-contain select-text [scrollbar-width:thin]">
              {filteredAllTests.length === 0 ? (
                <div className="py-16 px-4 text-center space-y-3">
                  <div className="w-14 h-14 rounded-full bg-blue-50 dark:bg-blue-950/60 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center mx-auto border border-blue-500/20 shadow-xs">
                    <BookOpen className="w-7 h-7" />
                  </div>
                  <h4 className="text-base font-bold text-[#1f1f1f] dark:text-[#e3e3e3]">
                    {historySearchQuery || historyTopicFilter !== 'all'
                      ? 'No matching assessments found'
                      : 'No saved assessments yet'}
                  </h4>
                  <p className="text-xs sm:text-sm text-[#5e5e5e] dark:text-[#9aa0a6] max-w-md mx-auto">
                    {historySearchQuery || historyTopicFilter !== 'all'
                      ? 'Try clearing the search query or adjusting your topic filter.'
                      : 'Create and save your first assessment in TestCreator Studio to see it in your history.'}
                  </p>
                  {(historySearchQuery || historyTopicFilter !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistorySearchQuery('');
                        setHistoryTopicFilter('all');
                      }}
                      className="mt-2 px-5 py-2 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#041e49] text-xs font-bold transition-[transform,opacity,background-color,color] cursor-pointer shadow-2xs active:scale-95"
                    >
                      Reset Search & Filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-w-6xl mx-auto">
                  {filteredAllTests.map((t) => {
                    const isCurrent = t.id === editingTestId;
                    const qCount = t.questions?.length || (t as any).questionCount || 0;
                    const isLoadingThis = loadingHistoryTestId === t.id;
                    const minutes = t.timeLimitMinutes || 15;
                    const timeDisplay = minutes > 0 ? `${minutes}m` : 'Untimed';
                    const isLongTitle = (t.title || '').trim().length > 30;

                    return (
                      <div 
                        key={t.id} 
                        onClick={() => handleLoadPreviousTest(t)}
                        className={`p-3.5 sm:p-4 rounded-[24px] bg-white dark:bg-[#1e2024] hover:bg-[#fbfcfe] dark:hover:bg-[#23262c] border-0 shadow-[0_2px_6px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.05)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)] hover:shadow-[0_6px_16px_rgba(0,0,0,0.12)] dark:hover:shadow-[0_6px_20px_rgba(0,0,0,0.5)] transition-[transform,opacity,background-color,color] duration-200 relative overflow-hidden cursor-pointer group flex flex-col justify-between gap-2.5 ${
                          isCurrent ? 'ring-2 ring-[#0b57d0] dark:ring-[#a8c7fa]' : ''
                        }`}
                      >
                        {/* Top: Topic tag above title & Title */}
                        <div className="w-full space-y-0.5">
                          {t.topic && (
                            <span className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-wider text-[#0b57d0] dark:text-[#a8c7fa] block truncate">
                              {t.topic}
                            </span>
                          )}
                          <div className="flex items-center gap-2">
                            <h3 className="text-[13px] sm:text-sm font-semibold text-[#1f1f1f] dark:text-[#e3e3e3] group-hover:text-[#0b57d0] dark:group-hover:text-[#a8c7fa] transition-colors leading-snug break-words">
                              {t.title}
                            </h3>
                            {isCurrent && (
                              <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-[#d3e3fd]/80 dark:bg-[#004a77]/60 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0">
                                Loaded
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Bottom Row: Question count, time, action buttons */}
                        <div className="flex items-center justify-between w-full pt-0.5">
                          <div className="flex items-center gap-1.5 text-[11px] text-[#5e5e5e] dark:text-[#9aa0a6] font-medium leading-none">
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#444746] dark:text-[#c4c7c5] px-1 py-0.5 leading-none">
                              {isLoadingThis ? (
                                <Loader2 className="w-3.5 h-3.5 text-[#0b57d0] dark:text-[#a8c7fa] animate-spin shrink-0" />
                              ) : (
                                <Package className="w-3.5 h-3.5 text-[#5e5e5e] dark:text-[#9aa0a6] shrink-0" strokeWidth={2.2} />
                              )}
                              <span className="leading-none">{isLoadingThis ? 'Loading...' : `${qCount} Qs`}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#444746] dark:text-[#c4c7c5] px-1 py-0.5 leading-none">
                              <Clock className="w-3.5 h-3.5 text-[#6750a4] dark:text-[#d0bcff] shrink-0" strokeWidth={2.2} />
                              <span className="leading-none">{timeDisplay}</span>
                            </span>
                          </div>

                          {/* Quick Share / Export / Delete icon buttons */}
                          <div 
                            className="flex items-center gap-0.5 sm:gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleShareTest(t);
                              }}
                              className="w-7 h-7 rounded-full bg-[#f0f4f9] hover:bg-[#e2e7f0] dark:bg-[#282a30] dark:hover:bg-[#34374a] text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer border-0 active:scale-95"
                              title="Share test link"
                            >
                              {copiedShareTestId === t.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Share2 className="w-3.5 h-3.5" />
                              )}
                            </button>

                            {onExportJson && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onExportJson(t, 'txt');
                                }}
                                className="w-7 h-7 rounded-full bg-[#f0f4f9] hover:bg-[#e2e7f0] dark:bg-[#282a30] dark:hover:bg-[#34374a] text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer border-0 active:scale-95"
                                title="Export this test (.txt)"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTestToDeleteId(t.id);
                              }}
                              className="w-7 h-7 rounded-full bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-600 dark:text-rose-400 flex items-center justify-center transition-[transform,opacity,background-color,color] cursor-pointer border-0 active:scale-95"
                              title="Delete test"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <span 
                            onClick={() => handleLoadPreviousTest(t)}
                            className="material-symbols-outlined text-[14px] text-[#747775] dark:text-[#8e918f] group-hover:translate-x-0.5 transition-transform shrink-0 cursor-pointer"
                          >
                            chevron_right
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* SAVE CONFIRMATION POPUP MODAL */}
      <AnimatePresence>
        {isSaveConfirmModalOpen && (
          <motion.div 
            variants={studioBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={gpuAcceleratedStyle}
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/40"
          >
            <motion.div 
              variants={studioModalVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              style={gpuTransformStyle}
              className="bg-white dark:bg-[#1e2024] w-full max-w-sm rounded-[28px] border-0 shadow-[0_8px_28px_rgba(0,0,0,0.18)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-6 space-y-4 text-center"
            >
              <div className="w-12 h-12 rounded-full bg-[#d3e3fd] dark:bg-[#004a77] text-[#0b57d0] dark:text-[#c2e7ff] flex items-center justify-center mx-auto shadow-2xs">
                <Save className="w-6 h-6" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-zinc-100">
                {editingTestId ? 'Saved in System — Choose Release Mode' : 'Save Assessment?'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {editingTestId
                  ? `"${title}" is preserved in your system library. Choose how to publish changes${linkedPublishedBatches.length > 0 ? ` across ${linkedPublishedBatches.length} batch(es)` : ''}:`
                  : `Are you sure you want to save "${title}"?`}
              </p>
              {editingTestId ? (
                <div className="space-y-2 pt-2">
                  {linkedPublishedBatches.length > 0 && (
                    <div className="text-left p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200/70 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-300">
                      <span className="font-bold text-slate-800 dark:text-zinc-100">Published Batches ({linkedPublishedBatches.length}):</span>{' '}
                      {linkedPublishedBatches.map((b) => b.title).join(', ')}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleOpenRevisePanel}
                    className="w-full py-2.5 px-4 text-xs font-bold text-white bg-[#0b57d0] hover:bg-[#0842a0] rounded-full shadow-md cursor-pointer transition-[transform,opacity,background-color,color]"
                  >
                    Revise This Test (Keep Rankings & Grace)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmSave('new_session')}
                    className="w-full py-2.5 px-4 text-xs font-bold text-[#0b57d0] dark:text-[#a8c7fa] bg-[#d3e3fd]/60 dark:bg-[#004a77]/40 hover:bg-[#d3e3fd] rounded-full cursor-pointer transition-colors"
                  >
                    Start Live New Session (Fresh Corrected Test)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      preSaveSnapshotRef.current = null;
                      setIsSaveConfirmModalOpen(false);
                    }}
                    className="w-full py-2 text-xs font-semibold text-[#1d283a] dark:text-zinc-300 bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] rounded-full cursor-pointer transition-colors"
                  >
                    Keep Saved Locally Only (Done)
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsSaveConfirmModalOpen(false)}
                    className="flex-1 py-2.5 text-xs font-semibold text-[#1d283a] dark:text-zinc-300 bg-slate-100 dark:bg-[#222634] hover:bg-[#dedcd6] dark:hover:bg-[#282a39] rounded-full cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirmSave('auto')}
                    className="flex-1 py-2.5 text-xs font-bold text-white bg-[#0b57d0] hover:bg-[#0842a0] rounded-full shadow-md cursor-pointer transition-[transform,opacity,background-color,color]"
                  >
                    Yes, Save Now
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* REVISE TEST PANEL MODAL */}
      <AnimatePresence>
        {isRevisePanelOpen && (
          <motion.div
            variants={studioBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className="fixed inset-0 z-[130] bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          >
            <motion.div
              variants={studioModalVariants}
              className="bg-white dark:bg-[#1a1c22] border-0 rounded-[28px] max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                    Revise Published Test
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Configure grace marks, dropped questions, and original-vs-corrected Flip snapshots. Rankings will recompute automatically.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReviseShowAllQuestions((v) => !v)}
                  className="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 border-0 cursor-pointer shrink-0"
                >
                  {reviseShowAllQuestions ? `Changed Only (${reviseDiffs.length})` : `Show All (${questions.length})`}
                </button>
              </div>

              <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
                {linkedPublishedBatches.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/40 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                        Published Batches Affected ({selectedReviseBatchIds.length}/{linkedPublishedBatches.length})
                      </span>
                      <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                        All selected batches will revise & regrade
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {linkedPublishedBatches.map((b) => {
                        const checked = selectedReviseBatchIds.includes(b.id);
                        return (
                          <label
                            key={b.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-semibold cursor-pointer border transition ${
                              checked
                                ? 'bg-white dark:bg-zinc-900 border-indigo-400 text-indigo-800 dark:text-indigo-200'
                                : 'bg-white/50 dark:bg-zinc-900/40 border-slate-200 dark:border-zinc-700 text-slate-500'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedReviseBatchIds((prev) =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, b.id]))
                                    : prev.filter((id) => id !== b.id)
                                );
                              }}
                            />
                            <span>{b.title}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                {(reviseShowAllQuestions
                  ? questions.map((q, idx) => {
                      const existingDiff = reviseDiffs.find((d) => d.index === idx);
                      return existingDiff || {
                        index: idx,
                        questionId: q.id || `q_${idx + 1}`,
                        prevQuestion: q,
                        nextQuestion: q,
                        textOrOptionsChanged: false,
                        answerKeyChanged: false,
                        isNewOrReplaced: false,
                      };
                    })
                  : reviseDiffs
                ).map((diff) => {
                  const qId = diff.questionId;
                  const cfg = reviseConfigs[qId] || { graceMode: 'none', isDropped: false, keepSnapshot: false };
                  const qText = String(diff.nextQuestion.text || diff.nextQuestion.question || '').slice(0, 140);
                  return (
                    <div
                      key={qId}
                      className="p-3.5 rounded-2xl bg-[#f6f8fc] dark:bg-[#13151b] border border-slate-200/80 dark:border-zinc-800 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black text-[#0b57d0] dark:text-[#a8c7fa]">
                              Q{diff.index + 1}
                            </span>
                            {diff.answerKeyChanged && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                                Key Updated
                              </span>
                            )}
                            {diff.textOrOptionsChanged && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                Statement/Options Edited
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-700 dark:text-zinc-300 mt-1 line-clamp-2">
                            {qText || 'Question'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={cfg.isDropped ? 'drop' : cfg.graceMode}
                          onChange={(e) => {
                            const val = e.target.value;
                            setReviseConfigs((prev) => ({
                              ...prev,
                              [qId]: {
                                ...cfg,
                                isDropped: val === 'drop',
                                graceMode: val === 'drop' ? 'all' : (val as 'none' | 'all' | 'attempted'),
                              },
                            }));
                          }}
                          className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-slate-800 dark:text-zinc-100"
                        >
                          <option value="none">Standard Key Grading</option>
                          <option value="all">Grace Marks to All (+Marks)</option>
                          <option value="attempted">Grace Marks to Attempted Only</option>
                          <option value="drop">Drop Question (Grace Prior + Hide New)</option>
                        </select>

                        {diff.prevQuestion && diff.textOrOptionsChanged && (
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={cfg.keepSnapshot}
                              onChange={(e) =>
                                setReviseConfigs((prev) => ({
                                  ...prev,
                                  [qId]: { ...cfg, keepSnapshot: e.target.checked },
                                }))
                              }
                            />
                            <span>Enable Original ↔ Corrected Flip in Solutions</span>
                          </label>
                        )}
                      </div>
                    </div>
                  );
                })}
                {!reviseShowAllQuestions && reviseDiffs.length === 0 && (
                  <p className="text-xs text-center text-slate-500 py-6">
                    No question changes detected. Click &ldquo;Show All&rdquo; above if you want to grant grace marks or drop a question.
                  </p>
                )}
              </div>

              <div className="p-4 border-t border-slate-200 dark:border-zinc-800 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsRevisePanelOpen(false)}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-zinc-300 bg-slate-100 dark:bg-zinc-800 rounded-full border-0 cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmSave('revise')}
                  className="flex-1 py-2.5 px-4 text-xs font-bold text-white bg-[#0b57d0] hover:bg-[#0842a0] rounded-full shadow-md border-0 cursor-pointer"
                >
                  Publish Revision & Recompute Leaderboard
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* DELETE CONFIRMATION MODAL */}
      <AnimatePresence>
        {testToDeleteId && (
          <motion.div 
            variants={studioBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={gpuAcceleratedStyle}
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/40"
          >
            <motion.div 
              variants={studioModalVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              style={gpuTransformStyle}
              className="bg-white dark:bg-[#1e2024] w-full max-w-sm rounded-[28px] border-0 shadow-[0_8px_28px_rgba(0,0,0,0.18)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-5 space-y-4"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-rose-100 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Delete Assessment?</h3>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">This action cannot be undone.</p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#dedcd6] dark:border-zinc-800/60">
                <button 
                  type="button" 
                  onClick={() => setTestToDeleteId(null)} 
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-100 dark:bg-[#222634] text-[#1d283a] dark:text-zinc-300 hover:bg-[#dedcd6] dark:hover:bg-[#282a39] cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button 
                  type="button" 
                  onClick={handleConfirmDelete} 
                  className="px-4 py-1.5 rounded-full text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer transition-colors"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* UNIFIED JSON IMPORT MODAL */}
      <AnimatePresence>
        {isImportModalOpen && (
          <motion.div 
            variants={studioBackdropVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            style={gpuAcceleratedStyle}
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/40"
          >
            <motion.div 
              variants={studioModalVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              style={gpuTransformStyle}
              className="bg-white dark:bg-[#1e2024] w-full max-w-xl rounded-[28px] border-0 shadow-[0_8px_28px_rgba(0,0,0,0.18)] dark:shadow-[0_8px_32px_rgba(0,0,0,0.6)] p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-[#dedcd6] dark:border-zinc-800/60 pb-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Import Test Assessment (.txt)</h3>
                <button type="button" onClick={() => setIsImportModalOpen(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-[#c4c4cc] cursor-pointer"><X className="w-4 h-4" /></button>
              </div>

              {importError && (
                <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-semibold">
                  {importError}
                </div>
              )}
              {importSuccess && (
                <div className="p-2 rounded-2xl bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-semibold">
                  {importSuccess}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={handleImportDragOver}
                  onDragLeave={handleImportDragLeave}
                  onDrop={handleImportDrop}
                  className="w-full py-3 rounded-full border-2 border-dashed border-[#0b57d0] text-xs font-bold text-[#0b57d0] dark:border-[#a8c7fa] dark:text-[#a8c7fa] hover:bg-blue-50/50 dark:hover:bg-blue-950/30 flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <FileUp className="w-4 h-4" />
                  <span>Upload or Drag & Drop .txt file from device</span>
                </button>

                <div className="flex items-center justify-center gap-2 py-1 text-[11px] text-slate-500 dark:text-zinc-400">
                  <span>Template:</span>
                  <button
                    type="button"
                    onClick={handleDownloadSampleText}
                    className="font-bold text-[#0b57d0] dark:text-[#a8c7fa] hover:underline cursor-pointer"
                  >
                    Download Sample .txt Template
                  </button>
                </div>
                
                <div className="text-center text-[11px] text-slate-400 dark:text-zinc-500 font-semibold uppercase">or paste plain text</div>

                <textarea
                  value={importJsonText}
                  onChange={(e) => setImportJsonText(e.target.value)}
                  placeholder={"Paste sequential plain text (e.g. Title:, Topic:, Time:, Q1, Question:, A:, B:, Correct:, Explanation:)..."}
                  className="w-full h-36 p-3 text-xs font-mono bg-slate-100 dark:bg-[#12141a] text-slate-900 dark:text-zinc-100 rounded-2xl border border-[#dedcd6] dark:border-zinc-800/60 outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => setIsImportModalOpen(false)} className="px-4 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-[#222634] text-[#1d283a] dark:text-zinc-300 hover:bg-[#dedcd6] dark:hover:bg-[#282a39] rounded-full cursor-pointer transition-colors">Cancel</button>
                <button type="button" onClick={() => handleProcessImportJson(importJsonText)} className="px-4 py-1.5 text-xs font-bold bg-[#0b57d0] hover:bg-[#0842a0] text-white dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] dark:text-[#041e49] rounded-full cursor-pointer transition-colors">Import Assessment</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AI AGENT WORKSPACE PROMPT & COPY PROMPT VIEW (Full-Page on Mobile, Clean M3 Dialog on Desktop) */}
      <AnimatePresence>
        {isPromptDialogOpen && (
          <div className="fixed inset-0 z-50 flex flex-col md:items-center md:justify-center md:p-6 lg:p-8 overflow-hidden">
            {/* Desktop Backdrop */}
            <motion.div
              key="ai-agent-prompt-modal-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="fixed inset-0 bg-black/50 backdrop-blur-xs hidden md:block"
              onClick={() => setIsPromptDialogOpen(false)}
              aria-hidden="true"
            />

            {/* Fullscreen Mobile / Centered Rounded Desktop Container */}
            <motion.div
              key="ai-agent-prompt-modal-card"
              initial={{ opacity: 0, transform: 'scale3d(0.98, 0.98, 1) translate3d(0, 10px, 0)' }}
              animate={{ opacity: 1, transform: 'scale3d(1, 1, 1) translate3d(0, 0, 0)' }}
              exit={{ opacity: 0, transform: 'scale3d(0.98, 0.98, 1) translate3d(0, 10px, 0)' }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={gpuAcceleratedStyle}
              className="relative w-full h-full md:h-auto md:max-h-[88vh] md:max-w-2xl bg-white dark:bg-[#0b0c10] text-[#1f1f1f] dark:text-[#e3e3e3] flex flex-col md:rounded-[28px] md:shadow-2xl border-0 ring-0 outline-none overflow-hidden z-10"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header with Mobile Safe-Area Inset + Back Arrow / Desktop Close */}
              <div className="px-3.5 sm:px-6 pt-[calc(var(--android-status-bar-height,env(safe-area-inset-top,0px))+0.6rem)] md:pt-5 pb-3 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#0b0c10]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsPromptDialogOpen(false)}
                    aria-label="Back to Test Creator Studio"
                    className="md:hidden p-1.5 -ml-1.5 rounded-full text-[#1f1f1f] dark:text-[#e3e3e3] hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center transition active:scale-95 cursor-pointer border-0 ring-0 outline-none shrink-0"
                  >
                    <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
                  </button>

                  <div className="w-9 h-9 rounded-full bg-[#d3e3fd]/70 dark:bg-[#004a77]/50 text-[#0b57d0] dark:text-[#a8c7fa] flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>

                  <div className="min-w-0">
                    <h3 className="font-bold text-base sm:text-[17px] text-[#1f1f1f] dark:text-[#e3e3e3] tracking-tight truncate leading-tight">
                      AI Agent Workspace Prompt
                    </h3>
                    <p className="text-[11.5px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                      Copy and paste into any AI agent to build Elevate questions
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsPromptDialogOpen(false)}
                  aria-label="Close prompt modal"
                  className="hidden md:flex w-9 h-9 rounded-full items-center justify-center bg-[#f0f4f9] hover:bg-[#e1e8f2] dark:bg-[#1a1c22] dark:hover:bg-[#262932] text-[#1f1f1f] dark:text-[#e3e3e3] border-0 ring-0 outline-none cursor-pointer shrink-0 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 min-h-0 flex flex-col gap-3 px-4 sm:px-6 py-2 overflow-hidden">
                {/* Prompt Type Segmented Bar (Completely Ringless & Borderless Tonal Container) */}
                <div className="p-1 rounded-full bg-[#f0f4f9] dark:bg-[#17191f] border-0 ring-0 outline-none shadow-none grid grid-cols-3 gap-1 shrink-0">
                  {[
                    { id: 'both' as AiPromptVariant, label: 'Static + Dynamic' },
                    { id: 'static' as AiPromptVariant, label: 'Simple Static' },
                    { id: 'dynamic' as AiPromptVariant, label: 'Dynamic Only' },
                  ].map((tab) => {
                    const active = promptVariant === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPromptVariant(tab.id)}
                        className={`px-2.5 py-2 rounded-full text-[11.5px] sm:text-xs font-bold border-0 ring-0 outline-none focus:outline-none focus:ring-0 transition-[transform,opacity,background-color,color] cursor-pointer truncate ${
                          active
                            ? 'bg-[#0b57d0] text-white dark:bg-[#a8c7fa] dark:text-[#041e49] shadow-2xs'
                            : 'bg-transparent text-slate-600 dark:text-zinc-300 hover:text-[#1f1f1f] dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {/* Target Topic Type Bar (Borderless & Ringless Tonal Pill Input) */}
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-[#f0f4f9] dark:bg-[#17191f] focus-within:bg-[#e8eff9] dark:focus-within:bg-[#1e212a] border-0 ring-0 outline-none shadow-none transition-colors shrink-0">
                  <BookOpen className="w-4 h-4 text-[#0b57d0] dark:text-[#a8c7fa] shrink-0" />
                  <input
                    type="text"
                    value={promptTopicOverride}
                    onChange={(e) => setPromptTopicOverride(e.target.value)}
                    placeholder={`Target Topic (defaults to "${topic || 'General Mathematics'}")`}
                    className="flex-1 min-w-0 bg-transparent text-xs sm:text-[13px] font-medium text-[#1f1f1f] dark:text-[#e3e3e3] placeholder:text-slate-500 dark:placeholder:text-zinc-400 border-0 ring-0 outline-none focus:ring-0 focus:outline-none"
                  />
                  {promptTopicOverride && (
                    <button
                      type="button"
                      onClick={() => setPromptTopicOverride('')}
                      aria-label="Clear target topic"
                      className="w-5 h-5 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/10 text-slate-600 dark:text-zinc-300 hover:bg-black/10 dark:hover:bg-white/20 border-0 ring-0 outline-none cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Live Generated Prompt Content (Full-Height Elastic on Mobile, Borderless Tonal Surface) */}
                <textarea
                  readOnly
                  value={generatedMasterPrompt}
                  className="flex-1 min-h-[220px] md:min-h-[280px] md:max-h-[46vh] w-full p-3.5 sm:p-4 text-[12px] sm:text-[12.5px] leading-relaxed font-mono bg-[#f0f4f9] dark:bg-[#14161b] text-slate-800 dark:text-zinc-200 rounded-2xl border-0 ring-0 outline-none focus:ring-0 focus:outline-none resize-none overscroll-y-contain"
                />
              </div>

              {/* Sticky Footer */}
              <div className="px-4 sm:px-6 pt-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+0.85rem)] md:pb-5 flex items-center justify-between gap-3 shrink-0 bg-white dark:bg-[#0b0c10]">
                <span className="text-[11px] sm:text-xs text-slate-500 dark:text-zinc-400 leading-snug">
                  {promptVariant === 'static'
                    ? 'Variables ignored — clean static questions only.'
                    : promptVariant === 'dynamic'
                      ? 'Inline ranges + formulas + concrete base Vars.'
                      : 'Covers both Static (no vars) & Dynamic flows.'}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsPromptDialogOpen(false)}
                    className="hidden md:inline-flex px-4 py-2 text-xs font-semibold bg-[#f0f4f9] dark:bg-[#1a1c22] text-[#1d283a] dark:text-zinc-300 hover:bg-[#e1e8f2] dark:hover:bg-[#262932] rounded-full border-0 ring-0 outline-none cursor-pointer transition-colors"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    id="test-editor-modal-copy-prompt-btn"
                    onClick={handleCopyCanonicalAiPrompt}
                    className={`flex items-center gap-1.5 px-5 py-2.5 md:py-2 text-xs font-bold rounded-full border-0 ring-0 outline-none cursor-pointer transition-[transform,opacity,background-color,color] active:scale-95 shadow-2xs ${
                      copiedMasterPrompt
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#0b57d0] hover:bg-[#0842a0] text-white dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] dark:text-[#041e49]'
                    }`}
                  >
                    {copiedMasterPrompt ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Prompt</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* DIAGRAM PICKER MODAL */}
      <DiagramPickerModal
        isOpen={diagramModalTarget.isOpen}
        targetType={diagramModalTarget.targetType}
        optionIndex={diagramModalTarget.optionIndex}
        initialImageUrl={
          diagramModalTarget.isAdd
            ? undefined
            : diagramModalTarget.targetType === 'question'
            ? (diagramModalTarget.index !== undefined && diagramModalTarget.index >= 0
                ? currentQuestion.imageUrls?.[diagramModalTarget.index]
                : (currentQuestion.imageUrl || (currentQuestion as any).paperLayout?.imageUrl))
            : diagramModalTarget.targetType === 'option' && diagramModalTarget.optionIndex !== undefined
            ? currentQuestion.optionImages?.[diagramModalTarget.optionIndex]
            : (diagramModalTarget.index !== undefined && diagramModalTarget.index >= 0
                ? currentQuestion.explanationImageUrls?.[diagramModalTarget.index]
                : currentQuestion.explanationImageUrl)
        }
        onClose={() => setDiagramModalTarget((prev) => ({ ...prev, isOpen: false }))}
        onApply={handleApplyModalDiagram}
        questionNumber={currentQIndex + 1}
        questionText={currentQuestion?.text}
        questionOptions={currentQuestion?.options}
        questionExplanation={currentQuestion?.explanation || currentQuestion?.solution}
        targetContextText={
          diagramModalTarget.targetType === 'question'
            ? currentQuestion?.text
            : diagramModalTarget.targetType === 'option' && diagramModalTarget.optionIndex !== undefined
            ? currentQuestion?.options?.[diagramModalTarget.optionIndex]
            : currentQuestion?.explanation || currentQuestion?.solution
        }
        targetTitle={
          diagramModalTarget.targetType === 'question'
            ? `Question ${currentQIndex + 1}`
            : diagramModalTarget.targetType === 'option' && diagramModalTarget.optionIndex !== undefined
            ? `Question ${currentQIndex + 1} — Option ${String.fromCharCode(65 + diagramModalTarget.optionIndex)}`
            : `Question ${currentQIndex + 1} — Step-by-Step Explanation`
        }
        contextLabel={
          diagramModalTarget.targetType === 'question'
            ? 'Question Statement'
            : diagramModalTarget.targetType === 'option' && diagramModalTarget.optionIndex !== undefined
            ? `Option ${String.fromCharCode(65 + diagramModalTarget.optionIndex)}`
            : 'Step-by-Step Explanation'
        }
      />
      {cardMode === 'paper' && (
        <motion.div 
          drag
          dragMomentum={false}
          className="print:hidden fixed right-[16px] top-[260px] z-[200] flex flex-col items-end select-none cursor-grab active:cursor-grabbing"
        >
          <div className="bg-white/95 dark:bg-[#21222e]/95 backdrop-blur-md p-1 rounded-full shadow-md flex flex-col gap-1.5 items-center border border-slate-200/80 dark:border-zinc-800/60">
            <button
              type="button"
              onClick={() => setIsDockExpanded(!isDockExpanded)}
              className={`w-9 h-9 rounded-full transition-[transform,opacity,background-color,color] cursor-pointer flex items-center justify-center border-0 ring-0 outline-none shadow-none ${
                isDockExpanded
                  ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49]'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-[#222634] dark:hover:bg-[#282a39] text-slate-700 dark:text-zinc-200'
              }`}
              title={isDockExpanded ? "Collapse layout options" : "Expand layout options"}
            >
              {isDockExpanded ? (
                <ChevronUp className="w-4 h-4 animate-bounce" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {isDockExpanded && (
              <div className="flex flex-col gap-1.5 items-center mt-0.5 pt-1.5 border-t border-slate-100 dark:border-zinc-800/60 animate-in fade-in slide-in-from-top-1 duration-150">
                <button
                  type="button"
                  onClick={() => {
                    const nextMap: Record<string, 'tight' | 'balanced' | 'relaxed'> = {
                      balanced: 'tight',
                      tight: 'relaxed',
                      relaxed: 'balanced',
                    };
                    setLayoutDensity(nextMap[layoutDensity] || 'balanced');
                  }}
                  className={`w-8.5 h-8.5 rounded-full transition-colors cursor-pointer flex items-center justify-center text-[9px] font-extrabold border-0 ring-0 outline-none shadow-none ${
                    layoutDensity === 'tight'
                      ? 'bg-[#0b57d0] dark:bg-[#a8c7fa] text-white dark:text-[#041e49]'
                      : layoutDensity === 'relaxed'
                      ? 'bg-amber-500 text-white'
                      : 'bg-slate-100 dark:bg-[#222634] text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-[#282a39]'
                  }`}
                  title={`Page Density: ${layoutDensity.toUpperCase()} (Click to toggle Tight -> Relaxed -> Balanced)`}
                >
                  {layoutDensity === 'tight' ? 'MAX' : layoutDensity === 'relaxed' ? 'PAD' : 'BAL'}
                </button>

                <button
                  type="button"
                  onClick={() => setShowBadges(!showBadges)}
                  className={`w-8.5 h-8.5 rounded-full transition-colors cursor-pointer flex items-center justify-center border-0 ring-0 outline-none shadow-none ${
                    showBadges
                      ? 'bg-slate-200 dark:bg-zinc-700 text-slate-900 dark:text-zinc-100 font-bold'
                      : 'bg-slate-100 dark:bg-[#222634] text-slate-600 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-[#282a39]'
                  }`}
                  title={showBadges ? 'Hide Edit Badges (Clean Preview)' : 'Show Edit Badges'}
                >
                  {showBadges ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300" />}
                </button>

                <button
                  type="button"
                  onClick={handleResetAllLayouts}
                  className="w-8.5 h-8.5 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-[#222634] dark:hover:bg-[#282a39] text-slate-700 dark:text-zinc-300 transition-colors cursor-pointer flex items-center justify-center border-0 ring-0 outline-none shadow-none group"
                  title="Reset all question paper layout overrides to Auto"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-700 dark:text-zinc-300 group-hover:-rotate-45 transition-transform" />
                </button>

                <button
                  type="button"
                  onClick={handlePrintA4}
                  className="w-8.5 h-8.5 rounded-full bg-[#0b57d0] hover:bg-[#0842a0] dark:bg-[#a8c7fa] dark:hover:bg-[#d3e3fd] text-white dark:text-[#041e49] transition-colors cursor-pointer flex items-center justify-center border-0 ring-0 outline-none shadow-none group"
                  title="Print A4 / Save as PDF"
                >
                  <Printer className="w-3.5 h-3.5 text-white dark:text-[#041e49] group-hover:scale-110 transition-transform" />
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </div>
  );
};

export default TestEditor;

