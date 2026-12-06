import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eraser,
  Flag,
  Grid,
  Headphones,
  Highlighter,
  Send,
  Volume2,
  X,
} from 'lucide-react';
import { resolveMediaUrl } from '../services/mediaStore';
import type {
  ExamQuestion,
  ExamSection,
  ExamTest,
  PassageHighlight,
  Submission,
  UserProfile,
} from '../types/exam';
import {
  countWords,
  formatDuration,
  getQuestionAnswerSlots,
  gradeSubmission,
} from '../utils/grading';
import { AudioPlayerBar } from './AudioPlayerBar';

interface StudentTestEngineProps {
  test: ExamTest;
  user: UserProfile;
  onExit: () => void;
  onSubmitted: (submission: Submission) => void;
}

interface FlatNavItem {
  slotId: string;
  questionId: string;
  sectionIndex: number;
  label: string;
}

function renderPassageWithHighlightsAndBlanks(
  text: string,
  highlights: PassageHighlight[],
  answers: Record<string, string>,
  questions: ExamQuestion[],
  onClickBlank: (qId: string) => void
): React.ReactNode {
  const paragraphs = text.split(/\n+/);

  const highlightTextNode = (segment: string, keyPrefix: string): React.ReactNode => {
    const activeQuotes = highlights
      .map((h) => h.quote)
      .filter((q) => q.length >= 2 && segment.includes(q));
    if (activeQuotes.length === 0) return segment;

    // Highlight first matching quote recursively for safe React rendering
    const quote = activeQuotes[0];
    const idx = segment.indexOf(quote);
    if (idx < 0) return segment;
    const before = segment.slice(0, idx);
    const after = segment.slice(idx + quote.length);
    return (
      <React.Fragment key={keyPrefix}>
        {before ? highlightTextNode(before, `${keyPrefix}-b`) : null}
        <mark className="passage-highlight">{quote}</mark>
        {after ? highlightTextNode(after, `${keyPrefix}-a`) : null}
      </React.Fragment>
    );
  };

  return paragraphs.map((para, pIdx) => {
    const parts = para.split(/(\{\{\d+\}\})/g);
    return (
      <p key={pIdx} className="mb-4 leading-relaxed text-[15px] text-slate-800">
        {parts.map((part, partIdx) => {
          const match = /^\{\{(\d+)\}\}$/.exec(part);
          if (match) {
            const num = Number(match[1]);
            const q = questions.find((item) => item.number === num);
            const selected = q ? answers[q.id] : '';
            return (
              <button
                key={`${pIdx}-${partIdx}`}
                type="button"
                onClick={() => q && onClickBlank(q.id)}
                className={`inline-flex items-center gap-1 mx-1 px-2 py-0.5 text-xs font-mono font-semibold rounded border transition-colors cursor-pointer ${
                  selected
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-300'
                    : 'bg-slate-100 text-slate-700 border-slate-300 hover:border-indigo-400'
                }`}
              >
                <span>({num})</span>
                <span>{selected || '_____'}</span>
              </button>
            );
          }
          return (
            <React.Fragment key={`${pIdx}-${partIdx}`}>
              {highlightTextNode(part, `${pIdx}-${partIdx}`)}
            </React.Fragment>
          );
        })}
      </p>
    );
  });
}

export const StudentTestEngine: React.FC<StudentTestEngineProps> = ({
  test,
  user,
  onExit,
  onSubmitted,
}) => {
  const [hasStarted, setHasStarted] = useState(false);
  const [soundTested, setSoundTested] = useState(false);
  const [activeSectionIdx, setActiveSectionIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [highlights, setHighlights] = useState<PassageHighlight[]>([]);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(
    test.timerMinutes ? test.timerMinutes * 60 : null
  );

  const passageContainerRef = useRef<HTMLDivElement | null>(null);
  const hasAutoSubmittedRef = useRef(false);

  const navItems: FlatNavItem[] = useMemo(() => {
    const items: FlatNavItem[] = [];
    test.sections.forEach((sec, sIdx) => {
      sec.questions.forEach((q) => {
        const slots = getQuestionAnswerSlots(q);
        slots.forEach((slot) => {
          items.push({
            slotId: slot.slotId,
            questionId: q.id,
            sectionIndex: sIdx,
            label: slot.label,
          });
        });
      });
    });
    return items;
  }, [test]);

  // Resolve diagram/map images
  useEffect(() => {
    let active = true;
    const loadImages = async () => {
      const resolved: Record<string, string> = {};
      for (const img of test.images) {
        const url = await resolveMediaUrl(img.url, img.indexedDbKey);
        if (url) resolved[img.id] = url;
      }
      if (active) setImageUrls(resolved);
    };
    loadImages();
    return () => {
      active = false;
    };
  }, [test.images]);

  const performSubmit = useCallback(() => {
    if (submitting) return;
    setSubmitting(true);
    const graded = gradeSubmission(test, answers);
    const submission: Submission = {
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      testId: test.id,
      testTitle: test.title,
      studentId: user.uid,
      studentName: user.displayName,
      studentEmail: user.email,
      answers,
      flaggedIds,
      highlights,
      results: graded.results,
      rawScore: graded.rawScore,
      totalPoints: graded.totalPoints,
      scaledScore: graded.scaledScore,
      maxScale: test.maxScale,
      ieltsHalfBandRounding: test.ieltsHalfBandRounding,
      gradingStatus: graded.gradingStatus,
      elapsedSeconds,
      submittedAt: new Date().toISOString(),
    };
    onSubmitted(submission);
  }, [
    submitting,
    test,
    answers,
    user,
    flaggedIds,
    highlights,
    elapsedSeconds,
    onSubmitted,
  ]);

  // Timer tick
  useEffect(() => {
    if (!hasStarted) return;
    const interval = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
      setRemainingSeconds((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          if (!hasAutoSubmittedRef.current) {
            hasAutoSubmittedRef.current = true;
            setTimeout(() => performSubmit(), 50);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [hasStarted, performSubmit]);

  const handleTestSound = () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const playTone = (freq: number, start: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.15, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur);
      };
      playTone(523.25, now, 0.25);
      playTone(659.25, now + 0.18, 0.35);
      setSoundTested(true);
    } catch {
      setSoundTested(true);
    }
  };

  const setAnswer = (slotId: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [slotId]: value }));
  };

  const toggleFlag = (qId: string) => {
    setFlaggedIds((prev) =>
      prev.includes(qId) ? prev.filter((id) => id !== qId) : [...prev, qId]
    );
  };

  const jumpToQuestion = (sectionIdx: number, questionId: string) => {
    setActiveSectionIdx(sectionIdx);
    setNavigatorOpen(false);
    setTimeout(() => {
      const el = document.getElementById(`question-card-${questionId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const handleHighlightSelection = (sectionId: string) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    const selectedText = selection.toString().trim();
    if (selectedText.length < 2) return;
    setHighlights((prev) => [
      ...prev,
      {
        id: `hl-${Date.now()}`,
        sectionId,
        quote: selectedText,
      },
    ]);
    selection.removeAllRanges();
  };

  const answeredCount = navItems.filter(
    (item) => (answers[item.slotId] || '').trim().length > 0
  ).length;
  const progressPct =
    navItems.length > 0
      ? Math.round((answeredCount / navItems.length) * 100)
      : 0;

  const currentSection: ExamSection | undefined =
    test.sections[activeSectionIdx];

  const activeTrack = useMemo(() => {
    if (!currentSection) return undefined;
    if (currentSection.audioTrackId) {
      return test.audioTracks.find((t) => t.id === currentSection.audioTrackId);
    }
    if (currentSection.layoutType === 'listening' && test.audioTracks.length > 0) {
      return test.audioTracks[0];
    }
    return undefined;
  }, [currentSection, test.audioTracks]);

  // Pre-Test Lobby
  if (!hasStarted) {
    const hasAudio = test.audioTracks.length > 0;
    return (
      <div className="min-h-screen bg-slate-50 py-12 px-6">
        <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-2xl p-8 space-y-6">
          <div className="space-y-2 border-b border-slate-200 pb-5">
            <div className="text-xs font-semibold text-indigo-600">
              {test.category} · Prepared by {test.teacherName}
            </div>
            <h1 className="text-2xl font-bold text-slate-900">{test.title}</h1>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-xs text-slate-500">Sections</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {test.sections.length}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-xs text-slate-500">Questions</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {navItems.length}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-xs text-slate-500">Time Limit</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {test.timerMinutes ? `${test.timerMinutes}m` : 'Untimed'}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-xs text-slate-500">Score Scale</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                /{test.maxScale}
              </div>
            </div>
          </div>

          {hasAudio ? (
            <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-indigo-950 flex items-center gap-2">
                    <Headphones className="w-4 h-4 text-indigo-600" />
                    Listening Audio Check Required
                  </div>
                  <p className="text-xs text-indigo-900 mt-1">
                    {test.listeningMode === 'strict'
                      ? 'Strict Exam Mode is enabled: audio plays once per track without pause or rewind.'
                      : 'Practice Mode is enabled: replay, seek bar, and speed controls are available.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleTestSound}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shrink-0 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Test Sound
                </button>
              </div>
              {soundTested ? (
                <div className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Audio output verified
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-4 pt-2">
            <button
              type="button"
              onClick={onExit}
              className="px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
            >
              Back to Exams
            </button>
            <button
              type="button"
              onClick={() => setHasStarted(true)}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors cursor-pointer"
            >
              Begin Exam
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderQuestionCard = (q: ExamQuestion) => {
    const isFlagged = flaggedIds.includes(q.id);
    const currentAns = answers[q.id] || '';
    const mapImageUrl = q.imageId ? imageUrls[q.imageId] : undefined;

    const wordCount = countWords(currentAns);
    const exceedsWordLimit =
      typeof q.wordLimit === 'number' &&
      q.wordLimit > 0 &&
      wordCount > q.wordLimit;

    return (
      <div
        key={q.id}
        id={`question-card-${q.id}`}
        className={`bg-white border rounded-xl p-5 space-y-4 transition-colors ${
          isFlagged ? 'border-amber-400' : 'border-slate-200'
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-bold text-slate-900">
                Question {q.number}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {q.points} {q.points === 1 ? 'point' : 'points'}
              </span>
              {q.wordLimitText ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-indigo-700">
                    {q.wordLimitText}
                  </span>
                </>
              ) : null}
            </div>
            <p className="text-sm font-medium text-slate-900 leading-relaxed">
              {q.prompt}
            </p>
          </div>

          <button
            type="button"
            onClick={() => toggleFlag(q.id)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border shrink-0 transition-colors cursor-pointer ${
              isFlagged
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
            {isFlagged ? 'Flagged' : 'Flag'}
          </button>
        </div>

        {/* Map / Diagram Image */}
        {mapImageUrl ? (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
            <img
              src={mapImageUrl}
              alt={`Diagram for Question ${q.number}`}
              referrerPolicy="no-referrer"
              className="max-h-80 w-full object-contain mx-auto rounded"
            />
          </div>
        ) : null}

        {/* MCQ / TFNG / YNNG / Matching Headings / Cloze MCQ / Map Labeling */}
        {(q.type === 'mcq' ||
          q.type === 'cloze_mcq' ||
          q.type === 'tfng' ||
          q.type === 'ynng' ||
          q.type === 'matching_headings' ||
          q.type === 'map_labeling') &&
        q.options ? (
          <div className="space-y-2">
            {q.options.map((opt, oIdx) => {
              const selected = currentAns === opt;
              return (
                <button
                  key={oIdx}
                  type="button"
                  onClick={() => setAnswer(q.id, opt)}
                  className={`w-full text-left px-4 py-2.5 rounded-lg border text-sm transition-colors flex items-center gap-3 cursor-pointer ${
                    selected
                      ? 'bg-indigo-50 border-indigo-600 text-indigo-950 font-medium'
                      : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full border flex items-center justify-center text-xs font-mono shrink-0 ${
                      selected
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'border-slate-300 text-slate-500'
                    }`}
                  >
                    {String.fromCharCode(65 + oIdx)}
                  </span>
                  <span>{opt}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Gap Fill */}
        {q.type === 'gap_fill' ? (
          <div className="space-y-2">
            <input
              type="text"
              value={currentAns}
              onChange={(e) => setAnswer(q.id, e.target.value)}
              placeholder="Type your answer..."
              className={`w-full px-3.5 py-2.5 text-sm bg-white border rounded-lg focus:outline-none focus:ring-2 ${
                exceedsWordLimit
                  ? 'border-amber-400 focus:ring-amber-500/20'
                  : 'border-slate-200 focus:ring-indigo-500/20 focus:border-indigo-600'
              }`}
            />
            {typeof q.wordLimit === 'number' ? (
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 font-mono tabular-nums">
                  Word count: {wordCount} / {q.wordLimit}
                </span>
                {exceedsWordLimit ? (
                  <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Exceeds word limit ({wordCount} words entered, max{' '}
                    {q.wordLimit})
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Form / Note / Table Completion */}
        {q.type === 'form_table' && q.tableRows ? (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-sm border-collapse">
              <tbody>
                {q.tableRows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={
                      rIdx === 0 && row.cells.some((c) => c.isHeader)
                        ? 'bg-slate-100 border-b border-slate-200'
                        : 'border-b border-slate-200 last:border-b-0'
                    }
                  >
                    {row.cells.map((cell, cIdx) => {
                      if (cell.isHeader) {
                        return (
                          <th
                            key={cIdx}
                            className="text-left px-4 py-2.5 text-xs font-semibold text-slate-700 border-r border-slate-200 last:border-r-0"
                          >
                            {cell.text}
                          </th>
                        );
                      }

                      if (cell.blankId) {
                        const blankVal = answers[cell.blankId] || '';
                        const bWords = countWords(blankVal);
                        const limit = cell.wordLimit ?? q.wordLimit;
                        const bExceeds =
                          typeof limit === 'number' &&
                          limit > 0 &&
                          bWords > limit;

                        const segments = cell.text.split(
                          `{{${cell.blankId}}}`
                        );
                        return (
                          <td
                            key={cIdx}
                            className="px-4 py-3 text-slate-800 border-r border-slate-200 last:border-r-0 align-top"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              {segments[0] ? <span>{segments[0]}</span> : null}
                              <input
                                type="text"
                                value={blankVal}
                                onChange={(e) =>
                                  setAnswer(cell.blankId!, e.target.value)
                                }
                                placeholder={`(${cell.blankNumber ?? q.number})`}
                                className={`px-2.5 py-1 text-sm font-medium bg-white border rounded-md min-w-[140px] focus:outline-none focus:ring-2 ${
                                  bExceeds
                                    ? 'border-amber-400 focus:ring-amber-500/20'
                                    : 'border-indigo-300 focus:ring-indigo-500/20 focus:border-indigo-600'
                                }`}
                              />
                              {segments[1] ? <span>{segments[1]}</span> : null}
                            </div>
                            {bExceeds ? (
                              <div className="mt-1.5 inline-flex items-center gap-1 text-xs text-amber-700 font-semibold">
                                <AlertTriangle className="w-3 h-3" />
                                {bWords} words (max {limit})
                              </div>
                            ) : null}
                          </td>
                        );
                      }

                      return (
                        <td
                          key={cIdx}
                          className="px-4 py-3 text-slate-700 font-medium border-r border-slate-200 last:border-r-0"
                        >
                          {cell.text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {/* Sentence Rewriting */}
        {q.type === 'sentence_rewrite' ? (
          <div className="space-y-3">
            {(q.rewriteKeyword || q.rewriteStarter) && (
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2">
                {q.rewriteKeyword ? (
                  <span>
                    Keyword:{' '}
                    <span className="font-mono font-bold text-indigo-700">
                      {q.rewriteKeyword}
                    </span>
                  </span>
                ) : null}
                {q.rewriteStarter ? (
                  <span>
                    Begin with:{' '}
                    <span className="font-semibold text-slate-900">
                      {q.rewriteStarter} ...
                    </span>
                  </span>
                ) : null}
              </div>
            )}
            <textarea
              rows={2}
              value={currentAns}
              onChange={(e) => setAnswer(q.id, e.target.value)}
              placeholder={
                q.rewriteStarter
                  ? `${q.rewriteStarter} ...`
                  : 'Write the transformed sentence here...'
              }
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
            />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Distraction-Free Top Progress & Timer Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-900 truncate">
              {test.title}
            </div>
            <div className="flex items-center gap-3 mt-1">
              <div className="w-36 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-600">
                {answeredCount}/{navItems.length} answered
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {remainingSeconds !== null ? (
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono font-bold tabular-nums ${
                  remainingSeconds <= 60
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : remainingSeconds <= 300
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-50 text-slate-800 border-slate-200'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {formatDuration(remainingSeconds)}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setNavigatorOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
            >
              <Grid className="w-3.5 h-3.5" />
              Navigator
            </button>

            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Submit
            </button>
          </div>
        </div>
      </header>

      {/* Collapsible Question Navigator Drawer */}
      {navigatorOpen ? (
        <div className="bg-white border-b border-slate-200 px-6 py-4">
          <div className="max-w-[1360px] mx-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800">
                Question Navigator
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                  Answered
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                  Flagged
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-slate-200" />
                  Unanswered
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {navItems.map((item) => {
                const isAnswered =
                  (answers[item.slotId] || '').trim().length > 0;
                const isFlagged = flaggedIds.includes(item.questionId);
                return (
                  <button
                    key={item.slotId}
                    type="button"
                    onClick={() =>
                      jumpToQuestion(item.sectionIndex, item.questionId)
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                      isFlagged
                        ? 'bg-amber-50 border-amber-400 text-amber-900'
                        : isAnswered
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-400'
                    }`}
                  >
                    <span>{item.label}</span>
                    {isFlagged ? <Flag className="w-3 h-3" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Sticky Audio Bar for Listening Sections */}
      {activeTrack && currentSection ? (
        <AudioPlayerBar
          track={activeTrack}
          sectionTitle={currentSection.title}
          startTime={currentSection.audioStartTime}
          mode={test.listeningMode}
        />
      ) : null}

      {/* Section Tabs */}
      {test.sections.length > 1 ? (
        <div className="bg-slate-100/70 border-b border-slate-200 px-6 py-2.5">
          <div className="max-w-[1360px] mx-auto flex items-center gap-2 overflow-x-auto">
            {test.sections.map((sec, idx) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSectionIdx(idx)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeSectionIdx === idx
                    ? 'bg-white text-indigo-700 border border-slate-200 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {sec.title}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Adaptive Section Body */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-6">
        {currentSection ? (
          <>
            <div className="mb-6">
              <h2 className="text-lg font-bold text-slate-900">
                {currentSection.title}
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                {currentSection.instructions}
              </p>
            </div>

            {currentSection.layoutType === 'reading' ||
            currentSection.layoutType === 'cloze' ? (
              /* Split-Screen Reading & Cloze View */
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 lg:sticky lg:top-24 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-slate-200">
                    <h3 className="text-base font-bold text-slate-900">
                      {currentSection.passageTitle || 'Reading Passage'}
                    </h3>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleHighlightSelection(currentSection.id)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-md cursor-pointer"
                        title="Select text in passage then click to highlight"
                      >
                        <Highlighter className="w-3.5 h-3.5" />
                        Highlight Selection
                      </button>
                      {highlights.some(
                        (h) => h.sectionId === currentSection.id
                      ) ? (
                        <button
                          type="button"
                          onClick={() =>
                            setHighlights((prev) =>
                              prev.filter(
                                (h) => h.sectionId !== currentSection.id
                              )
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          <Eraser className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div ref={passageContainerRef}>
                    {renderPassageWithHighlightsAndBlanks(
                      currentSection.passageText || '',
                      highlights.filter(
                        (h) => h.sectionId === currentSection.id
                      ),
                      answers,
                      currentSection.questions,
                      (qId) => {
                        const el = document.getElementById(
                          `question-card-${qId}`
                        );
                        el?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'center',
                        });
                      }
                    )}
                  </div>
                </div>

                <div className="lg:col-span-6 space-y-4">
                  {currentSection.questions.map((q) => renderQuestionCard(q))}
                </div>
              </div>
            ) : (
              /* Listening or Focused Single-Column View */
              <div className="max-w-3xl mx-auto space-y-5">
                {currentSection.questions.map((q) => renderQuestionCard(q))}
              </div>
            )}

            {/* Section Footer Pagination */}
            <div className="mt-8 pt-6 border-t border-slate-200 flex items-center justify-between">
              <button
                type="button"
                disabled={activeSectionIdx === 0}
                onClick={() => setActiveSectionIdx((i) => Math.max(0, i - 1))}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                Previous Section
              </button>
              {activeSectionIdx < test.sections.length - 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setActiveSectionIdx((i) =>
                      Math.min(test.sections.length - 1, i + 1)
                    )
                  }
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                >
                  Next Section
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSubmitModal(true)}
                  className="px-5 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                >
                  Finish &amp; Submit Exam
                </button>
              )}
            </div>
          </>
        ) : null}
      </main>

      {/* Submit Confirmation Modal */}
      {showSubmitModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                Submit Assessment?
              </h3>
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600">
              You have answered{' '}
              <span className="font-mono font-bold text-slate-900">
                {answeredCount}
              </span>{' '}
              of{' '}
              <span className="font-mono font-bold text-slate-900">
                {navItems.length}
              </span>{' '}
              items
              {flaggedIds.length > 0
                ? ` (${flaggedIds.length} flagged for review)`
                : ''}
              .
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
              >
                Continue Test
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={performSubmit}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
              >
                Confirm &amp; Submit
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};
