import React from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  Shield,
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
  mcq: 'MCQ',
  cloze_mcq: 'Cloze',
  tfng: 'TFNG',
  ynng: 'YNNG',
  matching_headings: 'Matching',
  gap_fill: 'Gap-Fill',
  form_table: 'Form / Table',
  map_labeling: 'Map Label',
  sentence_rewrite: 'Rewrite',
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
    <div className="min-h-screen bg-[#DEDBD2]">
      {canReveal && test && test.audioTracks.length > 0 ? (
        <AudioPlayerBar
          track={test.audioTracks[0]}
          sectionTitle="Review"
          mode="practice"
          isReviewUnlocked={true}
        />
      ) : null}

      <div className="max-w-[1040px] mx-auto px-6 py-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>
          <span className="text-xs text-[#4A5759] font-mono tabular-nums">
            {new Date(submission.submittedAt).toLocaleString()}
          </span>
        </div>

        {/* Score Summary */}
        <section className="bg-white border border-[#DEDBD2] rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-[#4A5759]">
              {submission.testTitle}
            </h1>
            <div className="flex flex-wrap items-center gap-3 text-xs text-[#4A5759]">
              <span>{submission.studentName}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                {formatDuration(submission.elapsedSeconds)}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={`inline-flex items-center gap-1 font-mono tabular-nums px-2 py-0.5 rounded ${
                  (submission.violationCount ?? 0) > 0
                    ? 'bg-[#EDAFB8] text-[#4A5759] font-semibold'
                    : 'bg-[#F7E1D7] text-[#4A5759]'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                {submission.violationCount ?? 0} violations
              </span>
              <span aria-hidden="true">·</span>
              {submission.gradingStatus === 'pending_review' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8]/60 font-semibold text-[#4A5759]">
                  <HelpCircle className="w-3.5 h-3.5" />
                  Pending Review
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1] font-semibold text-[#4A5759]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Graded
                </span>
              )}
            </div>
          </div>

          <div className="bg-[#F7E1D7] border border-[#DEDBD2] rounded-xl px-6 py-4 text-right shrink-0">
            <div className="text-xs font-semibold text-[#4A5759]">Score</div>
            <div className="text-3xl font-bold font-mono tabular-nums text-[#4A5759] mt-0.5">
              {formattedScaled} / {submission.maxScale}
            </div>
            <div className="text-xs font-mono tabular-nums text-[#4A5759]/80 mt-1">
              {submission.rawScore}/{submission.totalPoints} raw
            </div>
          </div>
        </section>

        {/* Breakdown */}
        <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#4A5759]">Breakdown</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from(breakdownMap.entries()).map(([type, stat]) => {
              const pct =
                stat.max > 0 ? Math.round((stat.earned / stat.max) * 100) : 0;
              return (
                <div
                  key={type}
                  className="p-3.5 bg-[#F7E1D7]/55 border border-[#DEDBD2] rounded-xl space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#4A5759]">
                      {TYPE_LABEL[type]}
                    </span>
                    <span className="font-mono tabular-nums font-bold text-[#4A5759]">
                      {stat.earned}/{stat.max}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#DEDBD2] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#B0C4B1]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Review */}
        {canReveal ? (
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-[#4A5759]">Review</h2>
            {submission.results.map((res, idx) => (
              <div
                key={`${res.questionId}-${idx}`}
                className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-[#4A5759]/75">
                    <span className="font-mono font-bold text-[#4A5759]">
                      {res.label}
                    </span>{' '}
                    · <span>{TYPE_LABEL[res.questionType]}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {res.status === 'correct' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1] text-[#4A5759]">
                        <CheckCircle2 className="w-4 h-4" />
                        {res.earnedPoints}/{res.maxPoints}
                      </span>
                    ) : res.status === 'ai_verified' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1] text-[#4A5759]">
                        <Sparkles className="w-4 h-4" />
                        AI Verified ({res.earnedPoints}/{res.maxPoints})
                      </span>
                    ) : res.status === 'pending' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F7E1D7] border border-[#EDAFB8] text-[#4A5759]">
                        <HelpCircle className="w-4 h-4" />
                        Pending
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8] text-[#4A5759]">
                        <XCircle className="w-4 h-4" />
                        0/{res.maxPoints}
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-sm font-medium text-[#4A5759]">
                  {res.prompt}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-[#DEDBD2]/35 border border-[#DEDBD2] rounded-lg">
                    <div className="text-[#4A5759]/70 font-semibold mb-1">
                      Yours
                    </div>
                    <div className="text-[#4A5759] font-medium">
                      {res.studentAnswer || '—'}
                    </div>
                  </div>
                  <div className="p-3 bg-[#B0C4B1]/35 border border-[#B0C4B1] rounded-lg">
                    <div className="text-[#4A5759]/80 font-semibold mb-1">
                      Key
                    </div>
                    <div className="text-[#4A5759] font-mono">
                      {res.expectedAnswer || 'Manual'}
                    </div>
                  </div>
                </div>

                {res.aiFeedback ? (
                  <div className="p-3 bg-[#F7E1D7] border border-[#DEDBD2] rounded-lg text-xs text-[#4A5759]">
                    <span className="font-semibold">AI Note:</span>{' '}
                    {res.aiFeedback}
                  </div>
                ) : null}

                {res.explanation ? (
                  <div className="text-xs text-[#4A5759]/80">
                    {res.explanation}
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : (
          <div className="bg-white border border-[#DEDBD2] rounded-xl p-5 text-xs text-[#4A5759]">
            Answer review hidden.
          </div>
        )}
      </div>
    </div>
  );
};
