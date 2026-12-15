import React, { Suspense, lazy, useMemo } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  Headphones,
  HelpCircle,
  RotateCcw,
  Shield,
} from 'lucide-react';
import type { ExamTest, Submission, UserProfile } from '../types/exam';
import { formatDuration, formatScoreValue } from '../utils/grading';

const StudentGradeChart = lazy(() =>
  import('./StudentGradeChart').then((m) => ({
    default: m.StudentGradeChart,
  }))
);

const BUILT_IN_DEMO_TEST_IDS = new Set([
  'demo-ielts-academic-01',
  'demo-english-cloze-02',
]);

interface StudentDashboardProps {
  user: UserProfile;
  tests: ExamTest[];
  submissions: Submission[];
  loading?: boolean;
  onStartTest: (test: ExamTest) => void;
  onViewSubmission: (submission: Submission) => void;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  user,
  tests,
  submissions,
  loading = false,
  onStartTest,
  onViewSubmission,
}) => {
  const visibleSubmissions = useMemo(() => {
    if (loading || tests.length >= 50) return submissions;
    const existingTestIds = new Set(tests.map((t) => t.id));
    return submissions.filter((sub) => existingTestIds.has(sub.testId));
  }, [submissions, tests, loading]);

  const latestSubmissionByTestId = useMemo(() => {
    const map = new Map<string, Submission>();
    for (const sub of visibleSubmissions) {
      if (!map.has(sub.testId)) {
        map.set(sub.testId, sub);
      }
    }
    return map;
  }, [visibleSubmissions]);

  const visibleTests = useMemo(
    () =>
      tests.filter(
        (test) =>
          BUILT_IN_DEMO_TEST_IDS.has(test.id) ||
          latestSubmissionByTestId.has(test.id)
      ),
    [tests, latestSubmissionByTestId]
  );

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-[#4A5759]/20 pb-4">
        <h1 className="text-2xl font-bold text-[#4A5759]">
          {user.displayName}
        </h1>
      </div>

      {/* Available & Completed Exams */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold text-[#4A5759]">Exams</h2>

        {loading && tests.length === 0 ? (
          <div className="bg-white border border-[#DEDBD2] rounded-xl p-6 text-center text-xs text-[#4A5759]/75">
            Loading...
          </div>
        ) : visibleTests.length === 0 ? (
          <div className="bg-white border border-[#DEDBD2] rounded-xl p-6 text-center text-xs text-[#4A5759]/75">
            No exams available yet. Open a test link from your teacher to begin.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleTests.map((test) => {
              const qCount = test.sections.reduce(
                (acc, s) => acc + s.questions.length,
                0
              );
              const latestSub = latestSubmissionByTestId.get(test.id);
              return (
                <div
                  key={test.id}
                  className="bg-white border border-[#DEDBD2] hover:bg-[#F7E1D7]/35 rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5759]/75">
                      <span>{test.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {qCount} items
                      </span>
                      {test.audioTracks.length > 0 ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[#4A5759] font-semibold">
                            <Headphones className="w-3 h-3" />
                            Audio
                          </span>
                        </>
                      ) : null}
                      {test.screenMonitor?.enabled ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[#4A5759] font-semibold">
                            <Shield className="w-3 h-3" />
                            Proctored
                          </span>
                        </>
                      ) : null}
                    </div>
                    <h3 className="text-base font-bold text-[#4A5759] leading-snug">
                      {test.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5759]/80">
                      <span className="font-mono tabular-nums">
                        /{test.maxScale}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {test.timerMinutes ? `${test.timerMinutes}m` : 'Untimed'}
                      </span>
                      {latestSub ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums font-semibold text-[#4A5759]">
                            Last:{' '}
                            {formatScoreValue(
                              latestSub.scaledScore,
                              latestSub.ieltsHalfBandRounding
                            )}
                            /{latestSub.maxScale}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-[#DEDBD2]">
                    {latestSub ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onViewSubmission(latestSub)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Review
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartTest(test)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retake
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onStartTest(test)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Start
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Grade History Chart */}
      <Suspense fallback={null}>
        <StudentGradeChart
          tests={tests}
          submissions={visibleSubmissions}
          loading={loading}
          onViewSubmission={onViewSubmission}
        />
      </Suspense>

      {/* Past Submissions */}
      <section className="space-y-4">
        <h2 className="text-sm font-bold text-[#4A5759]">Submissions</h2>

        {visibleSubmissions.length === 0 ? (
          <div className="bg-white border border-[#DEDBD2] rounded-xl p-6 text-xs text-[#4A5759]/75">
            No submissions yet.
          </div>
        ) : (
          <div className="bg-white border border-[#DEDBD2] rounded-xl overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-[#F7E1D7] border-b border-[#DEDBD2] text-xs font-bold text-[#4A5759]">
                  <th className="px-4 py-3">Exam</th>
                  <th className="px-4 py-3 text-right">Scaled</th>
                  <th className="px-4 py-3 text-right">Raw</th>
                  <th className="px-4 py-3 text-right">Time</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleSubmissions.map((sub) => (
                  <tr
                    key={sub.id}
                    className="border-b border-[#DEDBD2] last:border-b-0 hover:bg-[#F7E1D7]/45"
                  >
                    <td className="px-4 py-3 font-medium text-[#4A5759]">
                      {sub.testTitle}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#4A5759]">
                      {formatScoreValue(
                        sub.scaledScore,
                        sub.ieltsHalfBandRounding
                      )}
                      /{sub.maxScale}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#4A5759]/85">
                      {sub.rawScore}/{sub.totalPoints}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#4A5759]/85">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDuration(sub.elapsedSeconds)}
                      </span>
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
                      <button
                        type="button"
                        onClick={() => onViewSubmission(sub)}
                        className="px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-md cursor-pointer"
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
