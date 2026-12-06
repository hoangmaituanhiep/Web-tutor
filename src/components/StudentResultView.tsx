import React from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { ExamTest, QuestionType, Submission } from '../types/exam';
import { formatDuration, formatScoreValue } from '../utils/grading';
import { AudioPlayerBar } from './AudioPlayerBar';

interface StudentResultViewProps {
  submission: Submission;
  test: ExamTest | null;
  onBack: () => void;
}

const TYPE_LABEL: Record<QuestionType, string> = {
  mcq: 'Multiple Choice',
  cloze_mcq: 'Cloze MCQ',
  tfng: 'True / False / Not Given',
  ynng: 'Yes / No / Not Given',
  matching_headings: 'Matching Headings',
  gap_fill: 'Gap-Fill',
  form_table: 'Form / Table Completion',
  map_labeling: 'Map / Diagram Labeling',
  sentence_rewrite: 'Sentence Rewriting',
};

export const StudentResultView: React.FC<StudentResultViewProps> = ({
  submission,
  test,
  onBack,
}) => {
  const canReveal = test ? test.revealAnswersOnSubmit : true;
  const formattedScaled = formatScoreValue(
    submission.scaledScore,
    submission.ieltsHalfBandRounding
  );

  // Breakdown by question type
  const breakdownMap = new Map<
    QuestionType,
    { earned: number; max: number; count: number }
  >();
  for (const r of submission.results) {
    const prev = breakdownMap.get(r.questionType) || {
      earned: 0,
      max: 0,
      count: 0,
    };
    breakdownMap.set(r.questionType, {
      earned: prev.earned + r.earnedPoints,
      max: prev.max + r.maxPoints,
      count: prev.count + 1,
    });
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Unlocked Audio Review Bar if enabled */}
      {canReveal && test && test.audioTracks.length > 0 ? (
        <AudioPlayerBar
          track={test.audioTracks[0]}
          sectionTitle="Review Audio"
          mode="practice"
          isReviewUnlocked={true}
        />
      ) : null}

      <div className="max-w-[1040px] mx-auto px-6 py-8 space-y-8">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Dashboard
          </button>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Submitted {new Date(submission.submittedAt).toLocaleString()}
          </span>
        </div>

        {/* Score Summary Card */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-indigo-600">
              Assessment Result
            </div>
            <h1 className="text-2xl font-bold text-slate-900">
              {submission.testTitle}
            </h1>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span>{submission.studentName}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                {formatDuration(submission.elapsedSeconds)}
              </span>
              <span aria-hidden="true">·</span>
              {submission.gradingStatus === 'pending_review' ? (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                  <HelpCircle className="w-3.5 h-3.5" />
                  Pending Teacher Review
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Graded
                </span>
              )}
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl px-6 py-4 text-right shrink-0">
            <div className="text-xs font-medium text-slate-500">
              Scaled Score
            </div>
            <div className="text-3xl font-bold font-mono tabular-nums text-indigo-700 mt-0.5">
              {formattedScaled} / {submission.maxScale}
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-600 mt-1">
              {submission.rawScore} / {submission.totalPoints} raw points
            </div>
          </div>
        </section>

        {/* Breakdown by Question Type */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900">
            Performance by Question Type
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from(breakdownMap.entries()).map(([type, stat]) => {
              const pct =
                stat.max > 0 ? Math.round((stat.earned / stat.max) * 100) : 0;
              return (
                <div
                  key={type}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">
                      {TYPE_LABEL[type]}
                    </span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {stat.earned}/{stat.max}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-600"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Question-by-Question Review */}
        {canReveal ? (
          <section className="space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              Question-by-Question Review
            </h2>
            {submission.results.map((res, idx) => (
              <div
                key={`${res.questionId}-${idx}`}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">
                    <span className="font-mono font-bold text-slate-900">
                      {res.label}
                    </span>{' '}
                    · <span>{TYPE_LABEL[res.questionType]}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {res.status === 'correct' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 className="w-4 h-4" />
                        Correct ({res.earnedPoints}/{res.maxPoints})
                      </span>
                    ) : res.status === 'ai_verified' ? (
                      <span className="inline-flex items-center gap-1 text-indigo-700">
                        <Sparkles className="w-4 h-4" />
                        AI Verified ({res.earnedPoints}/{res.maxPoints})
                      </span>
                    ) : res.status === 'pending' ? (
                      <span className="inline-flex items-center gap-1 text-amber-700">
                        <HelpCircle className="w-4 h-4" />
                        Pending Review
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <XCircle className="w-4 h-4" />
                        Incorrect (0/{res.maxPoints})
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-sm font-medium text-slate-900">
                  {res.prompt}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-slate-500 font-semibold mb-1">
                      Your Answer
                    </div>
                    <div className="text-slate-900 font-medium">
                      {res.studentAnswer || '(No answer entered)'}
                    </div>
                  </div>
                  <div className="p-3 bg-emerald-50/50 border border-emerald-200 rounded-lg">
                    <div className="text-emerald-800 font-semibold mb-1">
                      Accepted Answer Key
                    </div>
                    <div className="text-emerald-950 font-mono">
                      {res.expectedAnswer || 'Manual teacher grading'}
                    </div>
                  </div>
                </div>

                {res.aiFeedback ? (
                  <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-xs text-indigo-950">
                    <span className="font-semibold">AI Verification Note:</span>{' '}
                    {res.aiFeedback}
                  </div>
                ) : null}

                {res.explanation ? (
                  <div className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">
                      Explanation:
                    </span>{' '}
                    {res.explanation}
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
            Your teacher has chosen to hide detailed answer keys and
            explanations after submission.
          </div>
        )}
      </div>
    </div>
  );
};
