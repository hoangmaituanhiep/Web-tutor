import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  Flag,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  readCachedTestSubmissions,
  writeCachedTestSubmissions,
} from '../services/clientCache';
import {
  listSubmissionsForTest,
  saveSubmission,
  subscribeTeacherRealtime,
} from '../services/dataStore';
import type {
  ExamTest,
  QuestionResult,
  Submission,
  UserProfile,
} from '../types/exam';
import {
  exportSubmissionsToCsv,
  formatDuration,
  formatScoreValue,
  recalculateSubmissionTotals,
} from '../utils/grading';

const TeacherWritingGrader = lazy(() =>
  import('./TeacherWritingGrader').then((m) => ({
    default: m.TeacherWritingGrader,
  }))
);

function extractReadableError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // Plain string
  }
  return raw.trim() || 'Failed to load submissions.';
}

interface TeacherDashboardProps {
  user?: UserProfile;
  tests: ExamTest[];
  useDemoMode: boolean;
  loadingTests?: boolean;
  focusTestId?: string | null;
  onCreateNew: () => void;
  onEditTest: (test: ExamTest) => void;
  onPreviewTest: (test: ExamTest) => void;
  onDeleteTest: (test: ExamTest) => Promise<void>;
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  user,
  tests,
  useDemoMode,
  loadingTests = false,
  focusTestId = null,
  onCreateNew,
  onEditTest,
  onPreviewTest,
  onDeleteTest,
}) => {
  const [selectedTestId, setSelectedTestId] = useState<string | null>(
    focusTestId || tests[0]?.id || null
  );
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [subsError, setSubsError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inspectingSub, setInspectingSub] = useState<Submission | null>(null);
  const [gradingWritingSub, setGradingWritingSub] =
    useState<Submission | null>(null);
  const [violationLogSub, setViolationLogSub] = useState<Submission | null>(
    null
  );
  const [verifyingKey, setVerifyingKey] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [testToDelete, setTestToDelete] = useState<ExamTest | null>(null);
  const [deletingTest, setDeletingTest] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (focusTestId) {
      setSelectedTestId(focusTestId);
    }
  }, [focusTestId]);

  const selectedTest = tests.find((t) => t.id === selectedTestId) || tests[0];

  useEffect(() => {
    if (!selectedTest) {
      setSubmissions([]);
      setSubsError(null);
      setLoadingSubs(false);
      return;
    }
    let active = true;
    const cacheUid = user?.uid || 'teacher';
    const cachedSubs = readCachedTestSubmissions(
      cacheUid,
      useDemoMode,
      selectedTest.id
    );
    if (cachedSubs) {
      setSubmissions(cachedSubs);
      setLoadingSubs(false);
    }

    const loadSubmissions = async () => {
      if (!cachedSubs) {
        setLoadingSubs(true);
      }
      setSubsError(null);
      try {
        const list = await listSubmissionsForTest(selectedTest.id, useDemoMode);
        if (active) {
          setSubmissions(list);
          writeCachedTestSubmissions(cacheUid, useDemoMode, selectedTest.id, list);
        }
      } catch (err) {
        if (active) setSubsError(extractReadableError(err));
      } finally {
        if (active) setLoadingSubs(false);
      }
    };

    void loadSubmissions();

    let unsubscribe: (() => void) | undefined;
    if (user) {
      unsubscribe = subscribeTeacherRealtime({
        user,
        useDemoMode,
        selectedTestId: selectedTest.id,
        onNotifications: () => {},
        onSubmissionsForTest: (liveSubs) => {
          if (active) {
            setSubmissions(liveSubs);
            setLoadingSubs(false);
            writeCachedTestSubmissions(
              cacheUid,
              useDemoMode,
              selectedTest.id,
              liveSubs
            );
          }
        },
      });
    }

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [selectedTest?.id, useDemoMode, reloadSeq, user]);

  const handleCopyShareLink = (testId: string) => {
    const url = `${window.location.origin}/?testId=${testId}`;
    navigator.clipboard.writeText(url);
    setCopiedId(testId);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleConfirmDeleteTest = async () => {
    if (!testToDelete || deletingTest) return;
    setDeletingTest(true);
    setDeleteError(null);
    try {
      const targetId = testToDelete.id;
      await onDeleteTest(testToDelete);
      if (inspectingSub?.testId === targetId) {
        setInspectingSub(null);
      }
      if (gradingWritingSub?.testId === targetId) {
        setGradingWritingSub(null);
      }
      if (violationLogSub?.testId === targetId) {
        setViolationLogSub(null);
      }
      if (selectedTestId === targetId) {
        setSelectedTestId(null);
      }
      setTestToDelete(null);
    } catch (err) {
      setDeleteError(extractReadableError(err));
    } finally {
      setDeletingTest(false);
    }
  };

  const handleAiVerifyResult = async (
    sub: Submission,
    res: QuestionResult,
    index: number
  ) => {
    setVerifyError(null);
    const key = `${sub.id}-${index}`;
    setVerifyingKey(key);

    try {
      const parentQ = selectedTest?.sections
        .flatMap((s) => s.questions)
        .find((q) => q.id === (res.parentQuestionId || res.questionId));

      const resp = await apiFetch('/api/ai/verify-rewrite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalPrompt: res.prompt,
          rewriteKeyword: parentQ?.rewriteKeyword,
          rewriteStarter: parentQ?.rewriteStarter,
          expectedAnswer: res.expectedAnswer,
          studentAnswer: res.studentAnswer,
          maxPoints: res.maxPoints,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI Verify failed.');
      }

      const ratio =
        typeof data.scoreRatio === 'number'
          ? Math.max(0, Math.min(1, data.scoreRatio))
          : data.isEquivalent
            ? 1
            : 0;
      const earnedPoints = Math.round(res.maxPoints * ratio * 100) / 100;

      const updatedResults = sub.results.map((item, idx) =>
        idx === index
          ? {
              ...item,
              status: 'ai_verified' as const,
              earnedPoints,
              aiFeedback: data.feedback || 'AI Verified.',
            }
          : item
      );

      const recalculated = recalculateSubmissionTotals({
        ...sub,
        results: updatedResults,
      });

      const saved = await saveSubmission(recalculated, useDemoMode);
      setInspectingSub(saved);
      setSubmissions((prev) => {
        const next = prev.map((s) => (s.id === saved.id ? saved : s));
        if (selectedTest) {
          writeCachedTestSubmissions(
            user?.uid || 'teacher',
            useDemoMode,
            selectedTest.id,
            next
          );
        }
        return next;
      });
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : 'AI Verify failed.'
      );
    } finally {
      setVerifyingKey(null);
    }
  };

  const handleManualScoreUpdate = async (
    sub: Submission,
    index: number,
    earnedPoints: number
  ) => {
    setVerifyError(null);
    try {
      const updatedResults = sub.results.map((item, idx) =>
        idx === index
          ? {
              ...item,
              status:
                earnedPoints > 0
                  ? ('correct' as const)
                  : ('incorrect' as const),
              earnedPoints,
            }
          : item
      );
      const recalculated = recalculateSubmissionTotals({
        ...sub,
        results: updatedResults,
      });
      const saved = await saveSubmission(recalculated, useDemoMode);
      setInspectingSub(saved);
      setSubmissions((prev) => {
        const next = prev.map((s) => (s.id === saved.id ? saved : s));
        if (selectedTest) {
          writeCachedTestSubmissions(
            user?.uid || 'teacher',
            useDemoMode,
            selectedTest.id,
            next
          );
        }
        return next;
      });
    } catch (err) {
      setVerifyError(extractReadableError(err));
    }
  };

  const pendingCount = submissions.filter(
    (s) => s.gradingStatus === 'pending_review'
  ).length;
  const avgScaled =
    submissions.length > 0
      ? submissions.reduce((acc, s) => acc + s.scaledScore, 0) /
        submissions.length
      : 0;

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#4A5759]/20 pb-4">
        <h1 className="text-2xl font-bold text-[#4A5759]">Dashboard</h1>

        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Exam
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-4">
          <div className="text-xs text-[#4A5759]/75">Exams</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#4A5759] mt-1">
            {tests.length}
          </div>
        </div>
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-4">
          <div className="text-xs text-[#4A5759]/75">Submissions</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#4A5759] mt-1">
            {submissions.length}
          </div>
        </div>
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-4">
          <div className="text-xs text-[#4A5759]/75">Pending</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#4A5759] mt-1">
            {pendingCount}
          </div>
        </div>
        <div className="bg-white border border-[#DEDBD2] rounded-xl p-4">
          <div className="text-xs text-[#4A5759]/75">Avg Score</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#4A5759] mt-1">
            {selectedTest
              ? `${formatScoreValue(avgScaled, selectedTest.ieltsHalfBandRounding)}/${selectedTest.maxScale}`
              : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Exams List */}
        <section className="lg:col-span-5 space-y-3">
          <h2 className="text-sm font-bold text-[#4A5759]">Exams</h2>
          {loadingTests && tests.length === 0 ? (
            <div className="bg-white border border-[#DEDBD2] rounded-xl p-6 text-xs text-[#4A5759]/75">
              Loading...
            </div>
          ) : tests.length === 0 ? (
            <div className="bg-white border border-[#DEDBD2] rounded-xl p-6 text-xs text-[#4A5759]/75">
              No exams yet.
            </div>
          ) : (
            <div className="space-y-3">
              {tests.map((test) => {
                const isSelected = selectedTest?.id === test.id;
                const qTotal = test.sections.reduce(
                  (acc, s) => acc + s.questions.length,
                  0
                );
                return (
                  <div
                    key={test.id}
                    onClick={() => setSelectedTestId(test.id)}
                    className={`border rounded-xl p-4 space-y-3 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#F7E1D7]/55 border-[#4A5759]'
                        : 'bg-white border-[#DEDBD2] hover:bg-[#F7E1D7]/45 hover:border-[#4A5759]/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#4A5759]/75">
                          <span>{test.category}</span>
                          <span>·</span>
                          <span>{test.published ? 'Published' : 'Draft'}</span>
                          <span>·</span>
                          <span className="font-mono tabular-nums">
                            {qTotal} items
                          </span>
                          {test.screenMonitor?.enabled ? (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-0.5 text-[#4A5759] font-semibold">
                                <Shield className="w-3 h-3" />
                                Monitor
                              </span>
                            </>
                          ) : null}
                        </div>
                        <h3 className="text-sm font-bold text-[#4A5759] mt-0.5 truncate">
                          {test.title}
                        </h3>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-[#4A5759] shrink-0">
                        /{test.maxScale}
                      </span>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#DEDBD2]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleCopyShareLink(test.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-md cursor-pointer"
                      >
                        {copiedId === test.id ? (
                          <>
                            <Check className="w-3 h-3" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy Link
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditTest(test)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/60 rounded-md cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onPreviewTest(test)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/60 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setTestToDelete(test);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#4A5759] bg-[#F7E1D7] hover:bg-[#EDAFB8] rounded-md whitespace-nowrap shrink-0 cursor-pointer ml-auto"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Submissions Table */}
        <section className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-[#4A5759] truncate">
              Submissions {selectedTest ? `· ${selectedTest.title}` : ''}
            </h2>
            {selectedTest && submissions.length > 0 ? (
              <button
                type="button"
                onClick={() =>
                  exportSubmissionsToCsv(selectedTest.title, submissions)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            ) : null}
          </div>

          {subsError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F7E1D7] border border-[#EDAFB8] text-[#4A5759] text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="font-medium truncate">{subsError}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={loadingSubs}
                  onClick={() => setReloadSeq((n) => n + 1)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-md cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${loadingSubs ? 'animate-spin' : ''}`}
                  />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setSubsError(null)}
                  aria-label="Dismiss"
                  className="p-1 text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : null}

          <div className="bg-white border border-[#DEDBD2] rounded-xl overflow-x-auto">
            {loadingSubs ? (
              <div className="p-6 text-center text-xs text-[#4A5759]/75">
                Loading...
              </div>
            ) : submissions.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#4A5759]/75">
                No submissions yet.
              </div>
            ) : (
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7E1D7] border-b border-[#DEDBD2] text-xs font-bold text-[#4A5759]">
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3 text-right">Scaled</th>
                    <th className="px-4 py-3 text-right">Raw</th>
                    <th className="px-4 py-3 text-right">Time</th>
                    <th className="px-4 py-3 text-right">Violations</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {submissions.map((sub) => {
                    const vCount = sub.violationCount ?? 0;
                    const hasWriting = sub.results.some(
                      (r) => r.questionType === 'writing'
                    );
                    return (
                      <tr
                        key={sub.id}
                        className="border-b border-[#DEDBD2] last:border-b-0 hover:bg-[#F7E1D7]/45"
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#4A5759] text-xs">
                            {sub.studentName}
                          </div>
                          <div className="text-xs text-[#4A5759]/70">
                            {sub.studentEmail}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#4A5759] text-xs">
                          {formatScoreValue(
                            sub.scaledScore,
                            sub.ieltsHalfBandRounding
                          )}
                          /{sub.maxScale}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#4A5759]/85 text-xs">
                          {sub.rawScore}/{sub.totalPoints}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-[#4A5759]/85 text-xs">
                          {formatDuration(sub.elapsedSeconds)}
                        </td>
                        <td className="px-4 py-3 text-right text-xs">
                          <button
                            type="button"
                            onClick={() => setViolationLogSub(sub)}
                            className={`font-mono tabular-nums font-semibold px-2 py-0.5 rounded cursor-pointer ${
                              vCount > 0
                                ? 'bg-[#EDAFB8] text-[#4A5759] hover:bg-[#EDAFB8]/80'
                                : 'text-[#4A5759]/75 hover:bg-[#F7E1D7]'
                            }`}
                          >
                            {vCount}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {sub.gradingStatus === 'pending_review' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8]/55 font-semibold text-[#4A5759]">
                              <HelpCircle className="w-3.5 h-3.5" />
                              Pending
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1]/55 font-semibold text-[#4A5759]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Graded
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyError(null);
                                setInspectingSub(sub);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            {hasWriting ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setVerifyError(null);
                                  setGradingWritingSub(sub);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-md cursor-pointer whitespace-nowrap"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Grade Writing
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Violation Log Modal */}
      {violationLogSub ? (
        <div className="fixed inset-0 z-50 bg-[#4A5759]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DEDBD2] rounded-2xl max-w-lg w-full max-h-[80vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7E1D7] rounded-t-2xl border-b border-[#DEDBD2] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#4A5759]" />
                <h3 className="text-sm font-bold text-[#4A5759]">
                  Violations · {violationLogSub.studentName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViolationLogSub(null)}
                className="text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-2">
              {!violationLogSub.violations ||
              violationLogSub.violations.length === 0 ? (
                <div className="text-xs text-[#4A5759]/75">
                  No violations logged.
                </div>
              ) : (
                violationLogSub.violations.map((v, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 p-3 bg-[#EDAFB8]/30 border border-[#EDAFB8] rounded-lg text-xs"
                  >
                    <div>
                      <div className="font-bold text-[#4A5759]">
                        {v.type.replace('_', ' ')}
                      </div>
                      <div className="font-mono text-[#4A5759]/80">
                        {new Date(v.timestamp).toLocaleTimeString()}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-[#4A5759]">
                      {v.awayMs > 0
                        ? `${(v.awayMs / 1000).toFixed(1)}s away`
                        : 'Instant'}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Individual Submission Inspector Modal */}
      {inspectingSub ? (
        <div className="fixed inset-0 z-50 bg-[#4A5759]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DEDBD2] rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 bg-[#F7E1D7] rounded-t-2xl border-b border-[#DEDBD2] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-[#4A5759] truncate">
                  {inspectingSub.studentName} · {inspectingSub.studentEmail}
                </h3>
                <p className="text-xs font-mono tabular-nums text-[#4A5759]/85 mt-0.5">
                  {formatScoreValue(
                    inspectingSub.scaledScore,
                    inspectingSub.ieltsHalfBandRounding
                  )}
                  /{inspectingSub.maxScale} ({inspectingSub.rawScore}/
                  {inspectingSub.totalPoints}) ·{' '}
                  {formatDuration(inspectingSub.elapsedSeconds)} ·{' '}
                  {inspectingSub.violationCount ?? 0} violations
                  {inspectingSub.flaggedIds?.length
                    ? ` · ${inspectingSub.flaggedIds.length} flagged`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {inspectingSub.results.some(
                  (r) => r.questionType === 'writing'
                ) ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = inspectingSub;
                      setInspectingSub(null);
                      setGradingWritingSub(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Grade Writing
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setInspectingSub(null)}
                  className="text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {verifyError ? (
                <div className="p-3 bg-[#EDAFB8]/35 border border-[#EDAFB8] rounded-lg text-xs font-medium text-[#4A5759]">
                  {verifyError}
                </div>
              ) : null}

              {inspectingSub.results.map((res, idx) => {
                const isVerifying =
                  verifyingKey === `${inspectingSub.id}-${idx}`;
                const isWriting = res.questionType === 'writing';
                const isFlagged = Boolean(
                  inspectingSub.flaggedIds?.includes(res.questionId) ||
                    (res.parentQuestionId &&
                      inspectingSub.flaggedIds?.includes(res.parentQuestionId))
                );
                return (
                  <div
                    key={`${res.questionId}-${idx}`}
                    className="p-4 bg-[#DEDBD2]/35 border border-[#DEDBD2] rounded-xl space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono font-bold text-[#4A5759]">
                          {res.label} · {res.questionType}
                        </span>
                        {isFlagged ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8]/70 text-[11px] font-semibold text-[#4A5759]">
                            <Flag className="w-3 h-3" />
                            Flagged
                          </span>
                        ) : null}
                        {isWriting && typeof res.wordCount === 'number' ? (
                          <span className="px-2 py-0.5 rounded bg-white border border-[#DEDBD2] text-[11px] font-mono text-[#4A5759]/80">
                            {res.wordCount} words
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        {res.status === 'correct' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1] text-[#4A5759]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {res.earnedPoints}/{res.maxPoints}
                          </span>
                        ) : res.status === 'ai_verified' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1] text-[#4A5759]">
                            <Sparkles className="w-3.5 h-3.5" />
                            AI Verified ({res.earnedPoints}/{res.maxPoints})
                          </span>
                        ) : res.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F7E1D7] border border-[#EDAFB8] text-[#4A5759]">
                            <HelpCircle className="w-3.5 h-3.5" />
                            Pending
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8] text-[#4A5759]">
                            <XCircle className="w-3.5 h-3.5" />
                            {res.earnedPoints}/{res.maxPoints}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs font-medium text-[#4A5759] whitespace-pre-wrap">
                      {res.prompt}
                    </p>

                    {isWriting ? (
                      <div className="p-3 bg-white border border-[#DEDBD2] rounded text-xs space-y-1">
                        <span className="text-[#4A5759]/70 block font-semibold">
                          Student Response
                        </span>
                        <div className="text-[#4A5759] whitespace-pre-wrap leading-relaxed">
                          {res.studentAnswer || '—'}
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div className="p-2.5 bg-white border border-[#DEDBD2] rounded">
                          <span className="text-[#4A5759]/70 block font-semibold">
                            Student
                          </span>
                          <span className="text-[#4A5759] whitespace-pre-wrap">
                            {res.studentAnswer || '—'}
                          </span>
                        </div>
                        <div className="p-2.5 bg-[#F7E1D7]/55 border border-[#DEDBD2] rounded">
                          <span className="text-[#4A5759]/70 block font-semibold">
                            Key
                          </span>
                          <span className="font-mono text-[#4A5759] whitespace-pre-wrap">
                            {res.expectedAnswer || '—'}
                          </span>
                        </div>
                      </div>
                    )}

                    {res.rubricScores && res.rubricScores.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {res.rubricScores.map((rs) => (
                          <span
                            key={rs.id}
                            className="px-2 py-0.5 rounded bg-[#F7E1D7] border border-[#DEDBD2] font-mono text-[#4A5759]"
                          >
                            {rs.label}: {rs.score}/{rs.maxPoints}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {res.teacherComment ? (
                      <div className="p-2.5 bg-[#F7E1D7] border border-[#DEDBD2] rounded text-xs text-[#4A5759] whitespace-pre-wrap">
                        <span className="font-semibold">Teacher Note:</span>{' '}
                        {res.teacherComment}
                      </div>
                    ) : null}

                    {res.explanation ? (
                      <div className="p-2.5 bg-white/80 border border-[#DEDBD2] rounded text-xs text-[#4A5759]/90 whitespace-pre-wrap">
                        <span className="font-semibold text-[#4A5759]">
                          Explanation:
                        </span>{' '}
                        {res.explanation}
                      </div>
                    ) : null}

                    {res.aiFeedback ? (
                      <div className="p-2.5 bg-[#F7E1D7] border border-[#B0C4B1] rounded text-xs text-[#4A5759] whitespace-pre-wrap">
                        <span className="font-semibold">AI Note:</span>{' '}
                        {res.aiFeedback}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {isWriting ? (
                        <button
                          type="button"
                          onClick={() => {
                            const target = inspectingSub;
                            setInspectingSub(null);
                            setGradingWritingSub(target);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Open Writing Grader
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              handleManualScoreUpdate(
                                inspectingSub,
                                idx,
                                res.maxPoints
                              )
                            }
                            className="px-2 py-1 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] hover:bg-[#B0C4B1] rounded cursor-pointer"
                          >
                            {res.maxPoints} pt
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleManualScoreUpdate(
                                inspectingSub,
                                idx,
                                res.maxPoints / 2
                              )
                            }
                            className="px-2 py-1 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] hover:bg-[#F7E1D7] rounded cursor-pointer"
                          >
                            {res.maxPoints / 2} pt
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleManualScoreUpdate(inspectingSub, idx, 0)
                            }
                            className="px-2 py-1 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] hover:bg-[#EDAFB8] rounded cursor-pointer"
                          >
                            0 pt
                          </button>
                        </div>
                      )}

                      {res.questionType === 'sentence_rewrite' ? (
                        <button
                          type="button"
                          disabled={isVerifying}
                          onClick={() =>
                            handleAiVerifyResult(inspectingSub, res, idx)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-lg cursor-pointer"
                        >
                          {isVerifying ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          AI Verify
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete Exam Confirmation Modal */}
      {testToDelete ? (
        <div className="fixed inset-0 z-50 bg-[#4A5759]/50 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-exam-modal-title"
            className="bg-white border border-[#DEDBD2] rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-[#4A5759] shrink-0" />
                <h3
                  id="delete-exam-modal-title"
                  className="text-base font-bold text-[#4A5759]"
                >
                  Delete Exam?
                </h3>
              </div>
              <button
                type="button"
                disabled={deletingTest}
                onClick={() => {
                  setTestToDelete(null);
                  setDeleteError(null);
                }}
                aria-label="Close"
                className="text-[#4A5759]/75 hover:text-[#4A5759] disabled:opacity-50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-[#4A5759]">
              <p className="font-semibold text-sm text-[#4A5759] break-words">
                {testToDelete.title}
              </p>
              <p className="text-[#4A5759]/80 leading-relaxed">
                This permanently deletes the exam and all student submissions
                for it from the database and student dashboards.
              </p>
            </div>

            {deleteError ? (
              <div className="p-3 bg-[#EDAFB8]/35 border border-[#EDAFB8] rounded-lg text-xs font-medium text-[#4A5759]">
                {deleteError}
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deletingTest}
                onClick={() => {
                  setTestToDelete(null);
                  setDeleteError(null);
                }}
                className="px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#F7E1D7]/80 border border-[#DEDBD2] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingTest}
                onClick={() => void handleConfirmDeleteTest()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#EDAFB8] hover:bg-[#EDAFB8]/85 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                {deletingTest ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Exam
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {gradingWritingSub ? (
        <Suspense fallback={null}>
          <TeacherWritingGrader
            test={selectedTest}
            submission={gradingWritingSub}
            useDemoMode={useDemoMode}
            onClose={() => setGradingWritingSub(null)}
            onInspectFull={() => {
              const target = gradingWritingSub;
              setGradingWritingSub(null);
              setInspectingSub(target);
            }}
            onSaved={(updated) => {
              setSubmissions((prev) => {
                const next = prev.map((s) =>
                  s.id === updated.id ? updated : s
                );
                if (selectedTest) {
                  writeCachedTestSubmissions(
                    user?.uid || 'teacher',
                    useDemoMode,
                    selectedTest.id,
                    next
                  );
                }
                return next;
              });
              setGradingWritingSub(null);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
};
