import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  HelpCircle,
  Loader2,
  Plus,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { listSubmissionsForTest, saveSubmission } from '../services/dataStore';
import type { ExamTest, QuestionResult, Submission } from '../types/exam';
import {
  exportSubmissionsToCsv,
  formatDuration,
  formatScoreValue,
  recalculateSubmissionTotals,
} from '../utils/grading';

interface TeacherDashboardProps {
  tests: ExamTest[];
  useDemoMode: boolean;
  onCreateNew: () => void;
  onEditTest: (test: ExamTest) => void;
  onPreviewTest: (test: ExamTest) => void;
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  tests,
  useDemoMode,
  onCreateNew,
  onEditTest,
  onPreviewTest,
}) => {
  const [selectedTestId, setSelectedTestId] = useState<string | null>(
    tests[0]?.id || null
  );
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inspectingSub, setInspectingSub] = useState<Submission | null>(null);
  const [verifyingKey, setVerifyingKey] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const selectedTest = tests.find((t) => t.id === selectedTestId) || tests[0];

  useEffect(() => {
    if (!selectedTest) {
      setSubmissions([]);
      return;
    }
    let active = true;
    setLoadingSubs(true);
    listSubmissionsForTest(selectedTest.id, useDemoMode)
      .then((list) => {
        if (active) setSubmissions(list);
      })
      .finally(() => {
        if (active) setLoadingSubs(false);
      });
    return () => {
      active = false;
    };
  }, [selectedTest?.id, useDemoMode]);

  const handleCopyShareLink = (testId: string) => {
    const url = `${window.location.origin}/?testId=${testId}`;
    navigator.clipboard.writeText(url);
    setCopiedId(testId);
    setTimeout(() => setCopiedId(null), 2000);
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
      // Find original question metadata for keyword/starter context
      const parentQ = selectedTest?.sections
        .flatMap((s) => s.questions)
        .find((q) => q.id === (res.parentQuestionId || res.questionId));

      const resp = await fetch('/api/ai/verify-rewrite', {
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
        throw new Error(data.error || 'AI verification failed.');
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
              aiFeedback: data.feedback || 'Verified by Gemini 4 Hydrogen.',
            }
          : item
      );

      const recalculated = recalculateSubmissionTotals({
        ...sub,
        results: updatedResults,
      });

      const saved = await saveSubmission(recalculated, useDemoMode);
      setInspectingSub(saved);
      setSubmissions((prev) =>
        prev.map((s) => (s.id === saved.id ? saved : s))
      );
    } catch (err) {
      setVerifyError(
        err instanceof Error ? err.message : 'Failed to run AI Verify.'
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
    const updatedResults = sub.results.map((item, idx) =>
      idx === index
        ? {
            ...item,
            status:
              earnedPoints > 0 ? ('correct' as const) : ('incorrect' as const),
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
    setSubmissions((prev) =>
      prev.map((s) => (s.id === saved.id ? saved : s))
    );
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
    <div className="max-w-[1320px] mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Teacher Assessment Dashboard
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage published exams, share test links, inspect student
            submissions, and export results.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Upload &amp; Create New Exam
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Exams</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {tests.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Submissions (Selected)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {submissions.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Review</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {pendingCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Average Scaled Score</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-indigo-700 mt-1">
            {selectedTest
              ? `${formatScoreValue(avgScaled, selectedTest.ieltsHalfBandRounding)} / ${selectedTest.maxScale}`
              : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Teacher Exams List */}
        <section className="lg:col-span-5 space-y-3">
          <h2 className="text-sm font-bold text-slate-900">Your Exams</h2>
          {tests.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
              No exams created yet. Click &ldquo;Upload &amp; Create New
              Exam&rdquo; to parse your first document.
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
                    className={`bg-white border rounded-xl p-4 space-y-3 cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-indigo-600 ring-1 ring-indigo-600/20'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-slate-500">
                          {test.category} · {test.published ? 'Published' : 'Draft'} ·{' '}
                          <span className="font-mono tabular-nums">
                            {qTotal} items
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 mt-0.5 truncate">
                          {test.title}
                        </h3>
                      </div>
                      <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
                        /{test.maxScale}
                      </span>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleCopyShareLink(test.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md cursor-pointer"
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onPreviewTest(test)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        Test Mode
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Submissions Table */}
        <section className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              Submissions {selectedTest ? `· ${selectedTest.title}` : ''}
            </h2>
            {selectedTest && submissions.length > 0 ? (
              <button
                type="button"
                onClick={() =>
                  exportSubmissionsToCsv(selectedTest.title, submissions)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export to CSV
              </button>
            ) : null}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            {loadingSubs ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Loading submissions...
              </div>
            ) : submissions.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No student submissions recorded for this exam yet. Copy the
                share link and open it as a Student to test.
              </div>
            ) : (
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3 text-right">Scaled</th>
                    <th className="px-4 py-3 text-right">Raw</th>
                    <th className="px-4 py-3 text-right">Time</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Review</th>
                  </tr>
                </thead>
                <tbody>
                  {submissions.map((sub) => (
                    <tr
                      key={sub.id}
                      className="border-b border-slate-200 last:border-b-0 hover:bg-slate-50/70"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 text-xs">
                          {sub.studentName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {sub.studentEmail}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-indigo-700 text-xs">
                        {formatScoreValue(
                          sub.scaledScore,
                          sub.ieltsHalfBandRounding
                        )}
                        /{sub.maxScale}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 text-xs">
                        {sub.rawScore}/{sub.totalPoints}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 text-xs">
                        {formatDuration(sub.elapsedSeconds)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {sub.gradingStatus === 'pending_review' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                            <HelpCircle className="w-3.5 h-3.5" />
                            Pending
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Graded
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectingSub(sub);
                            setVerifyError(null);
                          }}
                          className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md cursor-pointer"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Individual Submission Inspector Modal */}
      {inspectingSub ? (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {inspectingSub.studentName} · {inspectingSub.studentEmail}
                </h3>
                <p className="text-xs font-mono tabular-nums text-slate-600 mt-0.5">
                  Scaled:{' '}
                  {formatScoreValue(
                    inspectingSub.scaledScore,
                    inspectingSub.ieltsHalfBandRounding
                  )}{' '}
                  / {inspectingSub.maxScale} ({inspectingSub.rawScore}/
                  {inspectingSub.totalPoints} raw points)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingSub(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close submission inspector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {verifyError ? (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                  {verifyError}
                </div>
              ) : null}

              {inspectingSub.results.map((res, idx) => {
                const isVerifying =
                  verifyingKey === `${inspectingSub.id}-${idx}`;
                return (
                  <div
                    key={`${res.questionId}-${idx}`}
                    className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-slate-900">
                        {res.label} · {res.questionType}
                      </span>
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        {res.status === 'correct' ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Correct ({res.earnedPoints}/{res.maxPoints})
                          </span>
                        ) : res.status === 'ai_verified' ? (
                          <span className="inline-flex items-center gap-1 text-indigo-700">
                            <Sparkles className="w-3.5 h-3.5" />
                            AI Verified ({res.earnedPoints}/{res.maxPoints})
                          </span>
                        ) : res.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <HelpCircle className="w-3.5 h-3.5" />
                            Pending Review
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-red-700">
                            <XCircle className="w-3.5 h-3.5" />
                            Incorrect (0/{res.maxPoints})
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs font-medium text-slate-800">
                      {res.prompt}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 bg-white border border-slate-200 rounded">
                        <span className="text-slate-500 block font-semibold">
                          Student Answer
                        </span>
                        <span className="text-slate-900">
                          {res.studentAnswer || '(Blank)'}
                        </span>
                      </div>
                      <div className="p-2.5 bg-white border border-slate-200 rounded">
                        <span className="text-slate-500 block font-semibold">
                          Answer Key
                        </span>
                        <span className="font-mono text-slate-900">
                          {res.expectedAnswer || '(None)'}
                        </span>
                      </div>
                    </div>

                    {res.aiFeedback ? (
                      <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded text-xs text-indigo-950">
                        <span className="font-semibold">Gemini Feedback:</span>{' '}
                        {res.aiFeedback}
                      </div>
                    ) : null}

                    {/* Teacher Grading Controls + AI Verify for Sentence Rewriting */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-500">
                          Override points:
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleManualScoreUpdate(
                              inspectingSub,
                              idx,
                              res.maxPoints
                            )
                          }
                          className="px-2 py-1 text-xs font-semibold bg-white border border-slate-200 hover:border-emerald-400 rounded cursor-pointer"
                        >
                          Full ({res.maxPoints})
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
                          className="px-2 py-1 text-xs font-semibold bg-white border border-slate-200 hover:border-amber-400 rounded cursor-pointer"
                        >
                          Half ({res.maxPoints / 2})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleManualScoreUpdate(inspectingSub, idx, 0)
                          }
                          className="px-2 py-1 text-xs font-semibold bg-white border border-slate-200 hover:border-red-400 rounded cursor-pointer"
                        >
                          Zero (0)
                        </button>
                      </div>

                      {res.questionType === 'sentence_rewrite' ? (
                        <button
                          type="button"
                          disabled={isVerifying}
                          onClick={() =>
                            handleAiVerifyResult(inspectingSub, res, idx)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg cursor-pointer"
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
    </div>
  );
};
