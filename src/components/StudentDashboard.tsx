import React from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Headphones,
  HelpCircle,
} from 'lucide-react';
import type { ExamTest, Submission, UserProfile } from '../types/exam';
import { formatDuration, formatScoreValue } from '../utils/grading';

interface StudentDashboardProps {
  user: UserProfile;
  tests: ExamTest[];
  submissions: Submission[];
  onStartTest: (test: ExamTest) => void;
  onViewSubmission: (submission: Submission) => void;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  user,
  tests,
  submissions,
  onStartTest,
  onViewSubmission,
}) => {
  return (
    <div className="max-w-[1200px] mx-auto px-6 py-8 space-y-10">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-bold text-slate-900">
          Welcome, {user.displayName}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Select an available exam to begin in Wayground Test Mode, or review
          your completed submissions.
        </p>
      </div>

      {/* Available Exams */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          Available Published Exams
        </h2>

        {tests.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
            No published exams are available yet. Ask your teacher for a
            shareable exam link (`/?testId=...`).
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {tests.map((test) => {
              const qCount = test.sections.reduce(
                (acc, s) => acc + s.questions.length,
                0
              );
              return (
                <div
                  key={test.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
                >
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span>{test.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{test.sections.length} sections</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {qCount} items
                      </span>
                      {test.audioTracks.length > 0 ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-indigo-700 font-medium">
                            <Headphones className="w-3 h-3" />
                            Audio
                          </span>
                        </>
                      ) : null}
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 leading-snug">
                      {test.title}
                    </h3>
                    <div className="text-xs text-slate-600">
                      Instructor: {test.teacherName} · Scale /{test.maxScale} ·{' '}
                      {test.timerMinutes
                        ? `${test.timerMinutes} min timer`
                        : 'Untimed'}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                    <span className="text-xs text-slate-500">
                      {test.listeningMode === 'strict' &&
                      test.audioTracks.length > 0
                        ? 'Strict Listening Mode'
                        : 'Standard / Practice Mode'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onStartTest(test)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer"
                    >
                      Open Exam
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Past Submissions */}
      <section className="space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          My Completed Submissions
        </h2>

        {submissions.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
            You have not submitted any exams yet.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3">Exam</th>
                  <th className="px-4 py-3 text-right">Scaled Score</th>
                  <th className="px-4 py-3 text-right">Raw Score</th>
                  <th className="px-4 py-3 text-right">Time</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {submissions.map((sub) => (
                  <tr
                    key={sub.id}
                    className="border-b border-slate-200 last:border-b-0 hover:bg-slate-50/60"
                  >
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {sub.testTitle}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-indigo-700">
                      {formatScoreValue(
                        sub.scaledScore,
                        sub.ieltsHalfBandRounding
                      )}{' '}
                      / {sub.maxScale}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                      {sub.rawScore}/{sub.totalPoints}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDuration(sub.elapsedSeconds)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {sub.gradingStatus === 'pending_review' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                          <HelpCircle className="w-3.5 h-3.5" />
                          Pending Review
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
                        onClick={() => onViewSubmission(sub)}
                        className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md cursor-pointer"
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
