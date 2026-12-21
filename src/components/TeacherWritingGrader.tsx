import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Edit3,
  Highlighter,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  createWritingGradedNotification,
  saveSubmission,
} from '../services/dataStore';
import { resolveMediaUrl } from '../services/mediaStore';
import { ResolvedImage } from './ResolvedImage';
import type {
  ExamQuestion,
  ExamTest,
  QuestionResult,
  Submission,
  WritingAnnotation,
  WritingCriterionScore,
  WritingRubricMode,
} from '../types/exam';
import {
  countWords,
  formatScoreValue,
  recalculateSubmissionTotals,
} from '../utils/grading';
import {
  applyEditToText,
  computeTrackedChanges,
  createDefaultWritingRubric,
  sliceTextByAnnotations,
} from '../utils/writingDiff';

interface TeacherWritingGraderProps {
  test?: ExamTest;
  submission: Submission;
  useDemoMode: boolean;
  onClose: () => void;
  onInspectFull?: () => void;
  onSaved: (updated: Submission) => void;
}

type EditorTabMode = 'annotate' | 'revise' | 'preview';

function getSelectionOffsetsWithin(
  container: HTMLElement | null
): { start: number; end: number; quote: string } | null {
  if (!container) return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (
    !container.contains(range.startContainer) ||
    !container.contains(range.endContainer)
  ) {
    return null;
  }

  const preRange = document.createRange();
  preRange.selectNodeContents(container);
  preRange.setEnd(range.startContainer, range.startOffset);
  const start = preRange.toString().length;
  const rawQuote = range.toString();
  const end = start + rawQuote.length;
  if (end <= start || rawQuote.trim().length === 0) return null;
  return { start, end, quote: rawQuote };
}

function annotationBgClass(ann: WritingAnnotation): string {
  if (ann.type === 'edit') {
    return 'bg-[#B0C4B1]/55 underline decoration-[#4A5759] decoration-2';
  }
  if (ann.color === 'sage') return 'bg-[#B0C4B1]/45';
  if (ann.color === 'peach') return 'bg-[#F7E1D7]';
  return 'bg-[#EDAFB8]/50';
}

function isIeltsWritingTask(
  result: QuestionResult,
  test?: ExamTest,
  submission?: Submission
): boolean {
  if (result.rubricMode === 'ielts') return true;
  if (result.rubricMode === 'custom') return false;
  if (
    (test?.ieltsHalfBandRounding && test?.maxScale === 9) ||
    (submission?.ieltsHalfBandRounding && submission?.maxScale === 9)
  ) {
    return true;
  }
  const haystack = `${test?.category || ''} ${test?.title || ''} ${
    submission?.testTitle || ''
  } ${result.prompt || ''}`;
  return /\bielts\b/i.test(haystack);
}

async function resolveImagePayloadFromUrl(
  url?: string
): Promise<{ imageBase64: string; imageMimeType: string } | null> {
  if (!url) return null;
  const dataMatch = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(url);
  if (dataMatch) {
    return {
      imageMimeType: dataMatch[1],
      imageBase64: dataMatch[2],
    };
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return null;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(blob);
    });
    const parsed = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl);
    if (!parsed) return null;
    return {
      imageMimeType: parsed[1],
      imageBase64: parsed[2],
    };
  } catch {
    return null;
  }
}

export const TeacherWritingGrader: React.FC<TeacherWritingGraderProps> = ({
  test,
  submission,
  useDemoMode,
  onClose,
  onInspectFull,
  onSaved,
}) => {
  const writingIndices = useMemo(
    () =>
      submission.results
        .map((r, idx) => (r.questionType === 'writing' ? idx : -1))
        .filter((idx) => idx >= 0),
    [submission.results]
  );

  const [draftResults, setDraftResults] = useState<QuestionResult[]>(() =>
    submission.results.map((r) => {
      if (r.questionType !== 'writing') return r;
      const parentQ = test?.sections
        .flatMap((s) => s.questions)
        .find((q) => q.id === (r.parentQuestionId || r.questionId));
      const mode: WritingRubricMode =
        r.rubricMode || parentQ?.writingRubric?.mode || 'single';
      const defaultRubric = createDefaultWritingRubric(
        mode,
        r.maxPoints || submission.maxScale || 9
      );
      const existingScores =
        r.rubricScores && r.rubricScores.length > 0
          ? r.rubricScores
          : (parentQ?.writingRubric?.criteria || defaultRubric.criteria).map(
              (c) => ({
                id: c.id,
                label: c.label,
                score: 0,
                maxPoints: c.maxPoints || r.maxPoints || 9,
              })
            );
      return {
        ...r,
        wordCount: r.wordCount ?? countWords(r.studentAnswer),
        revisedText: r.revisedText ?? r.studentAnswer,
        annotations: r.annotations ? [...r.annotations] : [],
        rubricMode: mode,
        rubricScores: existingScores,
        teacherComment: r.teacherComment || '',
      };
    })
  );

  const [activePos, setActivePos] = useState(0);
  const [editorMode, setEditorMode] = useState<EditorTabMode>('annotate');
  const [pendingSelection, setPendingSelection] = useState<{
    start: number;
    end: number;
    quote: string;
  } | null>(null);
  const [selectionAction, setSelectionAction] = useState<
    'menu' | 'comment' | 'edit'
  >('menu');
  const [commentInput, setCommentInput] = useState('');
  const [editReplacementInput, setEditReplacementInput] = useState('');
  const [editNoteInput, setEditNoteInput] = useState('');
  const [showPromptDetails, setShowPromptDetails] = useState(true);
  const [promptImageUrls, setPromptImageUrls] = useState<
    Record<string, string>
  >({});
  const [saving, setSaving] = useState(false);
  const [aiGrading, setAiGrading] = useState(false);
  const [aiFocusOpen, setAiFocusOpen] = useState(false);
  const [aiExtraFocus, setAiExtraFocus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const essayContainerRef = useRef<HTMLDivElement | null>(null);

  const currentResultIdx = writingIndices[activePos] ?? 0;
  const currentResult = draftResults[currentResultIdx];

  const questionMap = useMemo(() => {
    const map = new Map<string, ExamQuestion>();
    for (const sec of test?.sections || []) {
      for (const q of sec.questions) {
        map.set(q.id, q);
      }
    }
    return map;
  }, [test]);

  useEffect(() => {
    let active = true;
    const loadImages = async () => {
      if (!test?.images || test.images.length === 0) return;
      const map: Record<string, string> = {};
      for (const img of test.images) {
        const resolved = await resolveMediaUrl(
          img.url,
          img.indexedDbKey,
          img.mediaAssetId
        );
        if (resolved) map[img.id] = resolved;
      }
      if (active) setPromptImageUrls(map);
    };
    void loadImages();
    return () => {
      active = false;
    };
  }, [test?.images]);

  if (!currentResult) {
    return null;
  }

  const currentQuestion = questionMap.get(
    currentResult.parentQuestionId || currentResult.questionId
  );
  const currentImage = currentQuestion?.imageId
    ? test?.images.find((im) => im.id === currentQuestion.imageId)
    : undefined;
  const currentImageUrl = currentQuestion?.imageId
    ? promptImageUrls[currentQuestion.imageId]
    : undefined;

  const updateCurrentResult = (patch: Partial<QuestionResult>) => {
    setDraftResults((prev) =>
      prev.map((item, idx) =>
        idx === currentResultIdx ? { ...item, ...patch } : item
      )
    );
  };

  const computePointsFromRubric = (
    scores: WritingCriterionScore[],
    maxPoints: number
  ): number => {
    const totalMax = scores.reduce((sum, c) => sum + (c.maxPoints || 0), 0);
    if (totalMax <= 0) return 0;
    const totalEarned = scores.reduce((sum, c) => sum + (c.score || 0), 0);
    const raw = (totalEarned / totalMax) * maxPoints;
    if (submission.ieltsHalfBandRounding) {
      return Math.round(raw * 2) / 2;
    }
    return Math.round(raw * 100) / 100;
  };

  const handleCaptureSelection = () => {
    if (editorMode !== 'annotate') return;
    const offsets = getSelectionOffsetsWithin(essayContainerRef.current);
    if (!offsets) return;
    setPendingSelection(offsets);
    setSelectionAction('menu');
    setCommentInput('');
    setEditReplacementInput(offsets.quote);
    setEditNoteInput('');
  };

  const addHighlightAnnotation = (color: 'blush' | 'sage' | 'peach') => {
    if (!pendingSelection) return;
    const ann: WritingAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startOffset: pendingSelection.start,
      endOffset: pendingSelection.end,
      quote: pendingSelection.quote,
      type: 'highlight',
      color,
      createdAt: new Date().toISOString(),
    };
    updateCurrentResult({
      annotations: [...(currentResult.annotations || []), ann],
    });
    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
  };

  const addCommentAnnotation = () => {
    if (!pendingSelection || !commentInput.trim()) return;
    const ann: WritingAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startOffset: pendingSelection.start,
      endOffset: pendingSelection.end,
      quote: pendingSelection.quote,
      type: 'comment',
      color: 'peach',
      comment: commentInput.trim(),
      createdAt: new Date().toISOString(),
    };
    updateCurrentResult({
      annotations: [...(currentResult.annotations || []), ann],
    });
    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setCommentInput('');
  };

  const addEditAnnotation = () => {
    if (!pendingSelection) return;
    const replacement = editReplacementInput;
    const ann: WritingAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startOffset: pendingSelection.start,
      endOffset: pendingSelection.end,
      quote: pendingSelection.quote,
      type: 'edit',
      color: 'sage',
      replacementText: replacement,
      comment: editNoteInput.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    const nextRevised = applyEditToText(
      currentResult.revisedText ?? currentResult.studentAnswer,
      currentResult.studentAnswer,
      pendingSelection.start,
      pendingSelection.end,
      replacement
    );
    updateCurrentResult({
      annotations: [...(currentResult.annotations || []), ann],
      revisedText: nextRevised,
    });
    window.getSelection()?.removeAllRanges();
    setPendingSelection(null);
    setEditNoteInput('');
  };

  const removeAnnotation = (annId: string) => {
    updateCurrentResult({
      annotations: (currentResult.annotations || []).filter(
        (a) => a.id !== annId
      ),
    });
  };

  const handleRubricModeChange = (mode: WritingRubricMode) => {
    if (mode === 'single') {
      updateCurrentResult({ rubricMode: 'single' });
      return;
    }
    const base = createDefaultWritingRubric(
      mode,
      currentResult.maxPoints || submission.maxScale || 9
    );
    const nextScores: WritingCriterionScore[] = base.criteria.map((c) => {
      const existing = (currentResult.rubricScores || []).find(
        (s) => s.id === c.id
      );
      return {
        id: c.id,
        label: existing?.label || c.label,
        score: existing?.score ?? 0,
        maxPoints: c.maxPoints,
      };
    });
    updateCurrentResult({
      rubricMode: mode,
      rubricScores: nextScores,
      earnedPoints: computePointsFromRubric(
        nextScores,
        currentResult.maxPoints
      ),
    });
  };

  const handleCriterionScoreChange = (critId: string, newScore: number) => {
    const nextScores = (currentResult.rubricScores || []).map((c) =>
      c.id === critId
        ? {
            ...c,
            score: Math.max(0, Math.min(c.maxPoints, newScore)),
          }
        : c
    );
    updateCurrentResult({
      rubricScores: nextScores,
      earnedPoints: computePointsFromRubric(
        nextScores,
        currentResult.maxPoints
      ),
    });
  };

  const handleCriterionMetaChange = (
    critId: string,
    patch: Partial<WritingCriterionScore>
  ) => {
    const nextScores = (currentResult.rubricScores || []).map((c) =>
      c.id === critId ? { ...c, ...patch } : c
    );
    updateCurrentResult({
      rubricScores: nextScores,
      earnedPoints: computePointsFromRubric(
        nextScores,
        currentResult.maxPoints
      ),
    });
  };

  const handleAddCustomCriterion = () => {
    const nextScores: WritingCriterionScore[] = [
      ...(currentResult.rubricScores || []),
      {
        id: `crit-${Date.now()}`,
        label: `Criterion ${(currentResult.rubricScores?.length || 0) + 1}`,
        score: 0,
        maxPoints: currentResult.maxPoints || 9,
      },
    ];
    updateCurrentResult({
      rubricMode: 'custom',
      rubricScores: nextScores,
      earnedPoints: computePointsFromRubric(
        nextScores,
        currentResult.maxPoints
      ),
    });
  };

  const handleRemoveCustomCriterion = (critId: string) => {
    const nextScores = (currentResult.rubricScores || []).filter(
      (c) => c.id !== critId
    );
    updateCurrentResult({
      rubricScores: nextScores,
      earnedPoints:
        nextScores.length > 0
          ? computePointsFromRubric(nextScores, currentResult.maxPoints)
          : currentResult.earnedPoints,
    });
  };

  const gradeSingleWritingIndex = async (
    targetIdx: number
  ): Promise<void> => {
    const item = draftResults[targetIdx];
    if (!item) return;

    const parentQ = questionMap.get(item.parentQuestionId || item.questionId);
    const useIelts = isIeltsWritingTask(item, test, submission);
    const defaultCritMax = item.maxPoints || submission.maxScale || 9;
    const baseIelts = createDefaultWritingRubric('ielts', defaultCritMax);

    const critMaxMap: Record<string, number> = {};
    for (const crit of baseIelts.criteria) {
      const existing = (item.rubricScores || []).find((s) => s.id === crit.id);
      critMaxMap[crit.id] = existing?.maxPoints || crit.maxPoints;
    }

    const imagePayload = parentQ?.imageId
      ? await resolveImagePayloadFromUrl(promptImageUrls[parentQ.imageId])
      : null;

    const resp = await apiFetch('/api/ai/grade-writing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: item.prompt,
        studentAnswer: item.studentAnswer || '',
        mode: useIelts ? 'ielts' : 'direct',
        maxPoints: item.maxPoints || submission.maxScale || (useIelts ? 9 : 10),
        criterionMaxPoints: useIelts ? critMaxMap : undefined,
        ieltsHalfBandRounding:
          useIelts || Boolean(submission.ieltsHalfBandRounding),
        minWords: parentQ?.minWords,
        recommendedWords: parentQ?.recommendedWords ?? parentQ?.wordLimit,
        extraInstructions: aiExtraFocus.trim() || undefined,
        imageBase64: imagePayload?.imageBase64,
        imageMimeType: imagePayload?.imageMimeType,
      }),
    });

    const data = (await resp.json()) as {
      error?: string;
      mode?: 'ielts' | 'direct';
      criteriaScores?: Record<string, number>;
      score?: number;
    };

    if (!resp.ok) {
      throw new Error(data.error || 'AI grading failed.');
    }

    if (useIelts && data.criteriaScores) {
      const nextScores: WritingCriterionScore[] = baseIelts.criteria.map(
        (crit) => {
          const existing = (item.rubricScores || []).find(
            (s) => s.id === crit.id
          );
          const maxCrit = existing?.maxPoints || crit.maxPoints;
          const rawScore = Number(data.criteriaScores?.[crit.id] ?? 0);
          const bounded = Math.max(0, Math.min(maxCrit, rawScore));
          return {
            id: crit.id,
            label: existing?.label || crit.label,
            score: bounded,
            maxPoints: maxCrit,
          };
        }
      );
      const earned = computePointsFromRubric(nextScores, item.maxPoints);
      setDraftResults((prev) =>
        prev.map((row, idx) =>
          idx === targetIdx
            ? {
                ...row,
                rubricMode: 'ielts',
                rubricScores: nextScores,
                earnedPoints: earned,
              }
            : row
        )
      );
      return;
    }

    const rawDirect = Number(data.score ?? 0);
    const boundedDirect = Math.max(
      0,
      Math.min(item.maxPoints || submission.maxScale || 10, rawDirect)
    );
    setDraftResults((prev) =>
      prev.map((row, idx) =>
        idx === targetIdx
          ? {
              ...row,
              rubricMode: 'single',
              earnedPoints: boundedDirect,
            }
          : row
      )
    );
  };

  const handleAiGradeCurrent = async () => {
    if (aiGrading || saving) return;
    setError(null);
    setAiGrading(true);
    try {
      await gradeSingleWritingIndex(currentResultIdx);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI grading failed.');
    } finally {
      setAiGrading(false);
    }
  };

  const handleAiGradeAll = async () => {
    if (aiGrading || saving) return;
    setError(null);
    setAiGrading(true);
    try {
      for (const idx of writingIndices) {
        await gradeSingleWritingIndex(idx);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI grading failed.');
    } finally {
      setAiGrading(false);
    }
  };

  const previewSubmission = recalculateSubmissionTotals({
    ...submission,
    results: draftResults,
  });

  const handleSaveGrade = async () => {
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      const finalizedResults = draftResults.map((r) =>
        r.questionType === 'writing'
          ? {
              ...r,
              status: 'correct' as const,
              wordCount: r.wordCount ?? countWords(r.studentAnswer),
            }
          : r
      );
      const recalculated = recalculateSubmissionTotals({
        ...submission,
        results: finalizedResults,
        gradedAt: new Date().toISOString(),
      });
      const saved = await saveSubmission(recalculated, useDemoMode);
      await createWritingGradedNotification({
        submission: saved,
        useDemoMode,
      });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save grade.');
    } finally {
      setSaving(false);
    }
  };

  const originalText = currentResult.studentAnswer || '';
  const revisedText = currentResult.revisedText ?? originalText;
  const annotations = currentResult.annotations || [];

  const diffSegments = useMemo(
    () => computeTrackedChanges(originalText, revisedText),
    [originalText, revisedText]
  );

  const annotateSlices = useMemo(
    () => sliceTextByAnnotations(originalText, 0, annotations),
    [originalText, annotations]
  );

  const wordCount = currentResult.wordCount ?? countWords(originalText);

  return (
    <div className="fixed inset-0 z-50 bg-[#4A5759]/60 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white border border-[#DEDBD2] rounded-2xl w-full max-w-[1280px] max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Bar */}
        <div className="px-5 py-3.5 bg-[#F7E1D7] border-b border-[#DEDBD2] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[#4A5759] truncate">
              Writing Grading · {submission.studentName}
            </h2>
            <p className="text-xs font-mono tabular-nums text-[#4A5759]/80">
              {submission.testTitle} · Total{' '}
              {formatScoreValue(
                previewSubmission.scaledScore,
                previewSubmission.ieltsHalfBandRounding
              )}
              /{previewSubmission.maxScale}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {writingIndices.length > 1 ? (
              <div className="flex items-center gap-1">
                {writingIndices.map((idx, pos) => (
                  <button
                    key={draftResults[idx].questionId}
                    type="button"
                    onClick={() => {
                      setActivePos(pos);
                      setPendingSelection(null);
                    }}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg cursor-pointer ${
                      pos === activePos
                        ? 'bg-[#4A5759] text-white'
                        : 'bg-white text-[#4A5759] border border-[#DEDBD2]'
                    }`}
                  >
                    {draftResults[idx].label || `Task ${pos + 1}`}
                  </button>
                ))}
              </div>
            ) : null}

            {onInspectFull ? (
              <button
                type="button"
                onClick={onInspectFull}
                className="px-2.5 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Full Submission
              </button>
            ) : null}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 text-[#4A5759] hover:bg-[#EDAFB8]/60 rounded-lg cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Split Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#DEDBD2]/35">
          {error ? (
            <div className="mb-4 p-3 bg-[#EDAFB8]/45 border border-[#EDAFB8] rounded-xl text-xs font-semibold text-[#4A5759]">
              {error}
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Student Response + Annotation / Revision / Tracked Preview */}
            <div className="lg:col-span-7 space-y-4">
              {/* Collapsible Task Prompt & Optional Image */}
              <div className="bg-white border border-[#DEDBD2] rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#4A5759]">
                    {currentResult.label} · {wordCount} words
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPromptDetails((v) => !v)}
                    className="text-xs font-semibold text-[#4A5759]/80 hover:underline cursor-pointer"
                  >
                    {showPromptDetails ? 'Hide Prompt' : 'Show Prompt'}
                  </button>
                </div>

                {showPromptDetails ? (
                  <div className="space-y-3 pt-1">
                    <p className="text-xs leading-relaxed text-[#4A5759]/90 whitespace-pre-wrap">
                      {currentResult.prompt}
                    </p>
                    {currentImage ? (
                      <div className="bg-[#F7E1D7]/45 border border-[#DEDBD2] rounded-lg p-2 flex items-center gap-3">
                        <ImageIcon className="w-4 h-4 text-[#4A5759] shrink-0" />
                        <ResolvedImage
                          image={currentImage}
                          src={currentImageUrl}
                          alt="Writing prompt diagram"
                          className="max-h-40 object-contain rounded bg-white"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Editor Mode Switch + Selection Action Bar */}
              <div className="bg-white border border-[#DEDBD2] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DEDBD2]">
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        ['annotate', 'Select & Annotate'],
                        ['revise', 'Edit Text'],
                        ['preview', 'Tracked Changes'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setEditorMode(mode);
                          setPendingSelection(null);
                        }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          editorMode === mode
                            ? 'bg-[#4A5759] text-white'
                            : 'bg-[#F7E1D7]/70 text-[#4A5759] hover:bg-[#B0C4B1]/50'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {editorMode === 'revise' && revisedText !== originalText ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentResult({ revisedText: originalText })
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#4A5759] hover:underline cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Edits
                    </button>
                  ) : null}
                </div>

                {/* Selection Floating Bar */}
                {editorMode === 'annotate' && pendingSelection ? (
                  <div className="p-3 bg-[#F7E1D7] border border-[#4A5759]/25 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#4A5759] truncate">
                        “{pendingSelection.quote}”
                      </span>
                      <button
                        type="button"
                        onClick={() => setPendingSelection(null)}
                        className="text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {selectionAction === 'menu' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => addHighlightAnnotation('blush')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-[#EDAFB8] text-[#4A5759] rounded-md cursor-pointer"
                        >
                          <Highlighter className="w-3.5 h-3.5" />
                          Highlight Blush
                        </button>
                        <button
                          type="button"
                          onClick={() => addHighlightAnnotation('sage')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-[#B0C4B1] text-[#4A5759] rounded-md cursor-pointer"
                        >
                          <Highlighter className="w-3.5 h-3.5" />
                          Highlight Sage
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectionAction('comment')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-[#DEDBD2] text-[#4A5759] hover:bg-[#DEDBD2]/40 rounded-md cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Add Comment
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectionAction('edit')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-[#4A5759] text-white rounded-md cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Replace / Edit
                        </button>
                      </div>
                    ) : null}

                    {selectionAction === 'comment' ? (
                      <div className="space-y-2">
                        <textarea
                          rows={2}
                          value={commentInput}
                          onChange={(e) => setCommentInput(e.target.value)}
                          placeholder="Write comment on selected text..."
                          className="w-full px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectionAction('menu')}
                            className="px-2.5 py-1 text-xs font-semibold text-[#4A5759] cursor-pointer"
                          >
                            Back
                          </button>
                          <button
                            type="button"
                            onClick={addCommentAnnotation}
                            className="px-3 py-1 text-xs font-semibold text-white bg-[#4A5759] rounded-md cursor-pointer"
                          >
                            Save Comment
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {selectionAction === 'edit' ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={editReplacementInput}
                          onChange={(e) =>
                            setEditReplacementInput(e.target.value)
                          }
                          placeholder="Replacement text (leave empty to delete)"
                          className="w-full px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                        />
                        <input
                          type="text"
                          value={editNoteInput}
                          onChange={(e) => setEditNoteInput(e.target.value)}
                          placeholder="Optional reason / note..."
                          className="w-full px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectionAction('menu')}
                            className="px-2.5 py-1 text-xs font-semibold text-[#4A5759] cursor-pointer"
                          >
                            Back
                          </button>
                          <button
                            type="button"
                            onClick={addEditAnnotation}
                            className="px-3 py-1 text-xs font-semibold text-white bg-[#4A5759] rounded-md cursor-pointer"
                          >
                            Apply Change
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : editorMode === 'annotate' ? (
                  <div className="text-[11px] text-[#4A5759]/70">
                    Select any phrase in the essay below to highlight, comment,
                    or replace.
                  </div>
                ) : null}

                {editorMode === 'annotate' ? (
                  <div
                    ref={essayContainerRef}
                    onMouseUp={handleCaptureSelection}
                    onTouchEnd={handleCaptureSelection}
                    className="min-h-[280px] p-4 bg-[#DEDBD2]/15 border border-[#DEDBD2] rounded-xl text-[15px] leading-relaxed text-[#4A5759] whitespace-pre-wrap select-text cursor-text"
                  >
                    {originalText ? (
                      annotateSlices.map((slice, sIdx) => {
                        const topAnn = slice.annotations[0];
                        return (
                          <span
                            key={`${slice.start}-${sIdx}`}
                            className={
                              topAnn ? `${annotationBgClass(topAnn)} rounded px-0.5` : ''
                            }
                            title={topAnn?.comment || topAnn?.replacementText || undefined}
                          >
                            {slice.text}
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-[#4A5759]/50">No response.</span>
                    )}
                  </div>
                ) : editorMode === 'revise' ? (
                  <textarea
                    rows={14}
                    value={revisedText}
                    onChange={(e) =>
                      updateCurrentResult({ revisedText: e.target.value })
                    }
                    className="w-full min-h-[280px] p-4 bg-white border border-[#DEDBD2] rounded-xl text-[15px] leading-relaxed text-[#4A5759] focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] resize-y"
                  />
                ) : (
                  <div className="min-h-[280px] p-4 bg-[#DEDBD2]/15 border border-[#DEDBD2] rounded-xl text-[15px] leading-relaxed text-[#4A5759] whitespace-pre-wrap">
                    {diffSegments.map((seg, idx) => {
                      if (seg.kind === 'delete') {
                        return (
                          <del
                            key={idx}
                            className="bg-[#EDAFB8]/60 text-[#4A5759] line-through px-0.5 rounded"
                          >
                            {seg.text}
                          </del>
                        );
                      }
                      if (seg.kind === 'insert') {
                        return (
                          <ins
                            key={idx}
                            className="bg-[#B0C4B1]/70 text-[#4A5759] no-underline font-semibold px-0.5 rounded"
                          >
                            {seg.text}
                          </ins>
                        );
                      }
                      const slices = sliceTextByAnnotations(
                        seg.text,
                        seg.originalStart,
                        annotations
                      );
                      return (
                        <React.Fragment key={idx}>
                          {slices.map((slice, si) => {
                            const topAnn = slice.annotations[0];
                            return (
                              <span
                                key={si}
                                className={
                                  topAnn ? `${annotationBgClass(topAnn)} rounded px-0.5` : ''
                                }
                              >
                                {slice.text}
                              </span>
                            );
                          })}
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Annotations List + Rubric + Overall Feedback */}
            <div className="lg:col-span-5 space-y-4">
              {/* Rubric & Score Card */}
              <div className="bg-white border border-[#DEDBD2] rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#DEDBD2]">
                  <span className="text-xs font-bold text-[#4A5759]">
                    Score &amp; Rubric
                  </span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['single', 'Single'],
                        ['ielts', 'IELTS 4'],
                        ['custom', 'Custom'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => handleRubricModeChange(mode)}
                        className={`px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                          (currentResult.rubricMode || 'single') === mode
                            ? 'bg-[#4A5759] border-[#4A5759] text-white'
                            : 'bg-white border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* AI Points-Only Grading Controls */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={aiGrading || saving}
                        onClick={() => void handleAiGradeCurrent()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        {aiGrading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Award className="w-3.5 h-3.5" />
                        )}
                        {aiGrading ? 'Grading...' : 'AI Grade'}
                      </button>
                      {writingIndices.length > 1 ? (
                        <button
                          type="button"
                          disabled={aiGrading || saving}
                          onClick={() => void handleAiGradeAll()}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#F7E1D7]/80 border border-[#DEDBD2] disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                        >
                          AI All ({writingIndices.length})
                        </button>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() => setAiFocusOpen((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4A5759]/80 hover:text-[#4A5759] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      {aiFocusOpen ? 'Hide Focus' : 'Prompt Focus'}
                    </button>
                  </div>

                  {aiFocusOpen ? (
                    <input
                      type="text"
                      value={aiExtraFocus}
                      onChange={(e) => setAiExtraFocus(e.target.value)}
                      placeholder="Optional extra rule for AI scorer (points only)..."
                      className="w-full px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                    />
                  ) : null}
                </div>

                {/* Single Score or Auto-Calculated Final Score */}
                <div className="flex items-center justify-between gap-3 bg-[#F7E1D7]/60 border border-[#DEDBD2] rounded-lg px-3.5 py-2.5">
                  <span className="text-xs font-semibold text-[#4A5759]">
                    Task Score
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={currentResult.maxPoints}
                      step={0.5}
                      value={currentResult.earnedPoints}
                      onChange={(e) =>
                        updateCurrentResult({
                          earnedPoints: Math.max(
                            0,
                            Math.min(
                              currentResult.maxPoints,
                              Number(e.target.value) || 0
                            )
                          ),
                        })
                      }
                      className="w-20 px-2.5 py-1 text-sm font-mono tabular-nums font-bold text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                    />
                    <span className="text-xs font-mono tabular-nums text-[#4A5759]/80">
                      / {currentResult.maxPoints}
                    </span>
                  </div>
                </div>

                {/* Criteria Breakdown (IELTS or Custom) */}
                {(currentResult.rubricMode === 'ielts' ||
                  currentResult.rubricMode === 'custom') && (
                  <div className="space-y-2.5">
                    {(currentResult.rubricScores || []).map((crit) => (
                      <div
                        key={crit.id}
                        className="p-2.5 bg-[#DEDBD2]/25 border border-[#DEDBD2] rounded-lg space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          {currentResult.rubricMode === 'custom' ? (
                            <input
                              type="text"
                              value={crit.label}
                              onChange={(e) =>
                                handleCriterionMetaChange(crit.id, {
                                  label: e.target.value,
                                })
                              }
                              className="flex-1 px-2 py-0.5 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                            />
                          ) : (
                            <span className="text-xs font-semibold text-[#4A5759]">
                              {crit.label}
                            </span>
                          )}

                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              min={0}
                              max={crit.maxPoints}
                              step={0.5}
                              value={crit.score}
                              onChange={(e) =>
                                handleCriterionScoreChange(
                                  crit.id,
                                  Number(e.target.value) || 0
                                )
                              }
                              className="w-16 px-2 py-0.5 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                            />
                            <span className="text-[11px] font-mono text-[#4A5759]/75">
                              /{crit.maxPoints}
                            </span>
                            {currentResult.rubricMode === 'custom' &&
                            (currentResult.rubricScores?.length || 0) > 1 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveCustomCriterion(crit.id)
                                }
                                className="p-0.5 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                                aria-label="Remove criterion"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ))}

                    {currentResult.rubricMode === 'custom' ? (
                      <button
                        type="button"
                        onClick={handleAddCustomCriterion}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#4A5759] hover:underline cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Criterion
                      </button>
                    ) : null}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#4A5759] mb-1">
                    Teacher Comment
                  </label>
                  <textarea
                    rows={3}
                    value={currentResult.teacherComment || ''}
                    onChange={(e) =>
                      updateCurrentResult({ teacherComment: e.target.value })
                    }
                    placeholder="Overall summary or advice..."
                    className="w-full px-3 py-2 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                  />
                </div>
              </div>

              {/* Annotations / Comments List */}
              <div className="bg-white border border-[#DEDBD2] rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#4A5759]">
                    Highlights, Comments &amp; Edits ({annotations.length})
                  </span>
                </div>

                {annotations.length === 0 ? (
                  <div className="text-xs text-[#4A5759]/65 py-2">
                    No inline annotations yet.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {annotations.map((ann) => (
                      <div
                        key={ann.id}
                        className="p-2.5 bg-[#F7E1D7]/45 border border-[#DEDBD2] rounded-lg text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold uppercase text-[10px] text-[#4A5759]">
                            {ann.type}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeAnnotation(ann.id)}
                            className="p-0.5 text-[#4A5759]/75 hover:bg-[#EDAFB8] rounded cursor-pointer"
                            aria-label="Remove annotation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="text-[#4A5759] italic truncate">
                          “{ann.quote}”
                        </div>
                        {ann.type === 'edit' ? (
                          <div className="text-[#4A5759] font-semibold">
                            → {ann.replacementText || '(deleted)'}
                          </div>
                        ) : null}
                        {ann.comment ? (
                          <div className="text-[#4A5759]/90 bg-white border border-[#DEDBD2] rounded px-2 py-1">
                            {ann.comment}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white border-t border-[#DEDBD2] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#F7E1D7]/80 border border-[#DEDBD2] rounded-lg cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveGrade()}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-lg cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            Save Grade &amp; Notify Student
          </button>
        </div>
      </div>
    </div>
  );
};
