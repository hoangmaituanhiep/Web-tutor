import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  HelpCircle,
  MessageSquare,
  Shield,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { resolveMediaUrl } from '../services/mediaStore';
import { ResolvedImage } from './ResolvedImage';
import type {
  ExamTest,
  QuestionType,
  Submission,
  WritingAnnotation,
} from '../types/exam';
import {
  countWords,
  formatDuration,
  formatScoreValue,
} from '../utils/grading';
import {
  computeTrackedChanges,
  sliceTextByAnnotations,
} from '../utils/writingDiff';
import { renderFormattedInline } from '../utils/inlineFormat';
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
  writing: 'Writing',
};

function writingAnnotationClass(ann: WritingAnnotation): string {
  if (ann.type === 'edit') {
    return 'bg-[#B0C4B1]/45 underline decoration-[#4A5759] decoration-2';
  }
  if (ann.color === 'sage') return 'bg-[#B0C4B1]/45';
  if (ann.color === 'peach') return 'bg-[#F7E1D7]';
  return 'bg-[#EDAFB8]/50';
}

export const StudentResultView: React.FC<StudentResultViewProps> = ({
  submission,
  test,
  onBack,
}) => {
  const canReveal = test ? test.revealAnswersOnSubmit : true;
  const hasWritingResults = submission.results.some(
    (r) => r.questionType === 'writing'
  );
  const [writingViewMode, setWritingViewMode] = useState<
    Record<string, 'tracked' | 'revised' | 'original'>
  >({});
  const [activeAnnId, setActiveAnnId] = useState<string | null>(null);
  const [promptImageUrls, setPromptImageUrls] = useState<
    Record<string, string>
  >({});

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
        {canReveal || hasWritingResults ? (
          <section className="space-y-4">
            <h2 className="text-sm font-bold text-[#4A5759]">Review</h2>
            {submission.results.map((res, idx) => {
              if (!canReveal && res.questionType !== 'writing') return null;

              if (res.questionType === 'writing') {
                const mode = writingViewMode[res.questionId] || 'tracked';
                const originalText = res.studentAnswer || '';
                const revisedText = res.revisedText ?? originalText;
                const annotations = res.annotations || [];
                const wordCount = res.wordCount ?? countWords(originalText);
                const diffSegments = computeTrackedChanges(
                  originalText,
                  revisedText
                );
                const parentQ = test?.sections
                  .flatMap((s) => s.questions)
                  .find(
                    (q) => q.id === (res.parentQuestionId || res.questionId)
                  );
                const promptImage = parentQ?.imageId
                  ? test?.images.find((im) => im.id === parentQ.imageId)
                  : undefined;
                const promptImageUrl = parentQ?.imageId
                  ? promptImageUrls[parentQ.imageId]
                  : undefined;

                return (
                  <div
                    key={`${res.questionId}-${idx}`}
                    className="bg-white border border-[#DEDBD2] rounded-xl p-5 sm:p-6 space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DEDBD2]">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5759]/80">
                        <span className="font-mono font-bold text-[#4A5759]">
                          {res.label}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Writing</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {wordCount} words
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-semibold">
                        {res.status === 'pending' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#F7E1D7] border border-[#EDAFB8] text-[#4A5759]">
                            <HelpCircle className="w-3.5 h-3.5" />
                            Pending Review
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#B0C4B1] text-[#4A5759] font-mono tabular-nums">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {res.earnedPoints}/{res.maxPoints}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <p className="text-sm font-medium text-[#4A5759] whitespace-pre-wrap">
                        {res.prompt}
                      </p>
                      {promptImage ? (
                        <div className="bg-[#F7E1D7]/45 border border-[#DEDBD2] rounded-lg p-3 inline-block">
                          <ResolvedImage
                            image={promptImage}
                            src={promptImageUrl}
                            alt={`${res.label} visual`}
                            className="max-h-56 object-contain rounded bg-white"
                          />
                        </div>
                      ) : null}
                    </div>

                    {/* View mode tabs + legend */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            ['tracked', 'Tracked Changes & Comments'],
                            ['revised', 'Clean Revised'],
                            ['original', 'Original'],
                          ] as const
                        ).map(([m, label]) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              setWritingViewMode((prev) => ({
                                ...prev,
                                [res.questionId]: m,
                              }))
                            }
                            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                              mode === m
                                ? 'bg-[#4A5759] text-white'
                                : 'bg-[#F7E1D7]/70 text-[#4A5759] hover:bg-[#B0C4B1]/50'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {mode === 'tracked' ? (
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#4A5759]/80">
                          <span className="inline-flex items-center gap-1">
                            <span className="px-1 bg-[#EDAFB8]/60 line-through rounded">
                              del
                            </span>
                            Removed
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="px-1 bg-[#B0C4B1]/70 font-semibold rounded">
                              ins
                            </span>
                            Added
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="px-1 bg-[#F7E1D7] rounded">
                              note
                            </span>
                            Highlight / Comment
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {/* Essay display */}
                    <div className="p-4 sm:p-5 bg-[#DEDBD2]/20 border border-[#DEDBD2] rounded-xl text-[15px] leading-relaxed text-[#4A5759] whitespace-pre-wrap">
                      {!originalText && !revisedText ? (
                        <span className="text-[#4A5759]/50">No response.</span>
                      ) : mode === 'original' ? (
                        originalText
                      ) : mode === 'revised' ? (
                        revisedText
                      ) : (
                        diffSegments.map((seg, sIdx) => {
                          if (seg.kind === 'delete') {
                            return (
                              <del
                                key={sIdx}
                                className="bg-[#EDAFB8]/60 text-[#4A5759] line-through px-0.5 rounded"
                              >
                                {seg.text}
                              </del>
                            );
                          }
                          if (seg.kind === 'insert') {
                            return (
                              <ins
                                key={sIdx}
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
                            <React.Fragment key={sIdx}>
                              {slices.map((slice, slIdx) => {
                                const topAnn = slice.annotations[0];
                                if (!topAnn) {
                                  return (
                                    <React.Fragment key={slIdx}>
                                      {slice.text}
                                    </React.Fragment>
                                  );
                                }
                                const isActive = activeAnnId === topAnn.id;
                                return (
                                  <span
                                    key={slIdx}
                                    onClick={() =>
                                      setActiveAnnId(isActive ? null : topAnn.id)
                                    }
                                    title={
                                      topAnn.comment ||
                                      topAnn.replacementText ||
                                      'Teacher note'
                                    }
                                    className={`${writingAnnotationClass(topAnn)} rounded px-0.5 cursor-pointer ${
                                      isActive ? 'ring-2 ring-[#4A5759]' : ''
                                    }`}
                                  >
                                    {slice.text}
                                  </span>
                                );
                              })}
                            </React.Fragment>
                          );
                        })
                      )}
                    </div>

                    {/* Rubric Breakdown */}
                    {res.rubricScores && res.rubricScores.length > 0 ? (
                      <div className="space-y-2">
                        <div className="text-xs font-bold text-[#4A5759]">
                          Rubric Criteria
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {res.rubricScores.map((crit) => {
                            const pct =
                              crit.maxPoints > 0
                                ? Math.min(
                                    100,
                                    Math.round(
                                      (crit.score / crit.maxPoints) * 100
                                    )
                                  )
                                : 0;
                            return (
                              <div
                                key={crit.id}
                                className="p-3 bg-[#F7E1D7]/50 border border-[#DEDBD2] rounded-lg space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold text-[#4A5759]">
                                    {crit.label}
                                  </span>
                                  <span className="font-mono tabular-nums font-bold text-[#4A5759]">
                                    {crit.score}/{crit.maxPoints}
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
                      </div>
                    ) : null}

                    {/* Teacher Comments & Annotations */}
                    {(annotations.length > 0 || res.teacherComment) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {annotations.length > 0 ? (
                          <div className="space-y-2">
                            <div className="text-xs font-bold text-[#4A5759] flex items-center gap-1.5">
                              <MessageSquare className="w-3.5 h-3.5" />
                              Comments &amp; Edits ({annotations.length})
                            </div>
                            <div className="space-y-2">
                              {annotations.map((ann) => (
                                <div
                                  key={ann.id}
                                  onClick={() => setActiveAnnId(ann.id)}
                                  className={`p-3 rounded-lg border text-xs space-y-1 cursor-pointer transition-colors ${
                                    activeAnnId === ann.id
                                      ? 'bg-[#F7E1D7] border-[#4A5759]'
                                      : 'bg-[#F7E1D7]/40 border-[#DEDBD2]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono font-bold uppercase text-[10px] text-[#4A5759]">
                                      {ann.type}
                                    </span>
                                  </div>
                                  <div className="italic text-[#4A5759]/85">
                                    “{ann.quote}”
                                  </div>
                                  {ann.type === 'edit' ? (
                                    <div className="font-semibold text-[#4A5759]">
                                      → {ann.replacementText || '(deleted)'}
                                    </div>
                                  ) : null}
                                  {ann.comment ? (
                                    <div className="text-[#4A5759] bg-white border border-[#DEDBD2] rounded px-2.5 py-1.5">
                                      {ann.comment}
                                    </div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}

                        {res.teacherComment ? (
                          <div className="space-y-2">
                            <div className="text-xs font-bold text-[#4A5759]">
                              Overall Feedback
                            </div>
                            <div className="p-3.5 bg-[#B0C4B1]/30 border border-[#B0C4B1] rounded-lg text-xs leading-relaxed text-[#4A5759] whitespace-pre-wrap">
                              {res.teacherComment}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              }

              return (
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

                  <p className="text-sm font-medium text-[#4A5759] whitespace-pre-line">
                    {renderFormattedInline(res.prompt)}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 bg-[#DEDBD2]/35 border border-[#DEDBD2] rounded-lg">
                      <div className="text-[#4A5759]/70 font-semibold mb-1">
                        Yours
                      </div>
                      <div className="text-[#4A5759] font-medium">
                        {res.studentAnswer
                          ? renderFormattedInline(res.studentAnswer)
                          : '—'}
                      </div>
                    </div>
                    <div className="p-3 bg-[#B0C4B1]/35 border border-[#B0C4B1] rounded-lg">
                      <div className="text-[#4A5759]/80 font-semibold mb-1">
                        Key
                      </div>
                      <div className="text-[#4A5759] font-mono">
                        {res.expectedAnswer
                          ? renderFormattedInline(res.expectedAnswer)
                          : 'Manual'}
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
                      {renderFormattedInline(res.explanation)}
                    </div>
                  ) : null}
                </div>
              );
            })}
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
