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
  Maximize2,
  Send,
  Shield,
  StickyNote,
  Volume2,
  X,
} from 'lucide-react';
import { resolveMediaUrl } from '../services/mediaStore';
import { ResolvedImage } from './ResolvedImage';
import type {
  ExamQuestion,
  ExamSection,
  ExamTest,
  PassageHighlight,
  ProctoringViolation,
  Submission,
  UserProfile,
  ViolationType,
} from '../types/exam';
import {
  countWords,
  formatDuration,
  getQuestionAnswerSlots,
  gradeSubmission,
} from '../utils/grading';
import { renderFormattedInline } from '../utils/inlineFormat';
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

const VIOLATION_LABEL: Record<ViolationType, string> = {
  tab_switch: 'Tab switch detected',
  window_blur: 'Window focus lost',
  fullscreen_exit: 'Fullscreen exited',
  copy_paste: 'Copy/paste blocked',
  context_menu: 'Right-click blocked',
};

function renderPassageWithHighlightsAndBlanks(
  text: string,
  highlights: PassageHighlight[],
  answers: Record<string, string>,
  questions: ExamQuestion[],
  onClickBlank: (qId: string) => void
): React.ReactNode {
  const paragraphs = text.split(/\n+/);

  return paragraphs.map((para, pIdx) => {
    if (/^-{3,}$/.test(para.trim())) {
      return <hr key={pIdx} className="my-4 border-[#DEDBD2]" />;
    }
    const parts = para.split(/(\{\{\d+\}\})/g);
    return (
      <p key={pIdx} className="mb-3 leading-relaxed text-[15px] text-[#4A5759]">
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
                    ? 'bg-[#B0C4B1] text-[#4A5759] border-[#B0C4B1]'
                    : 'bg-[#DEDBD2]/60 text-[#4A5759] border-[#4A5759]/40 hover:bg-[#F7E1D7]'
                }`}
              >
                <span>({num})</span>
                <span>{selected || '___'}</span>
              </button>
            );
          }
          return (
            <React.Fragment key={`${pIdx}-${partIdx}`}>
              {renderFormattedInline(part, highlights, `${pIdx}-${partIdx}`)}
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
  const [currentQuestionId, setCurrentQuestionId] = useState<string | null>(
    test.sections[0]?.questions[0]?.id || null
  );
  const highlightsStorageKey = `webtutor_local_highlights_v1:${user.uid}:${test.id}`;
  const noteStorageKey = `webtutor_local_notes_v1:${user.uid}:${test.id}`;

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [highlights, setHighlights] = useState<PassageHighlight[]>(() => {
    try {
      const raw = localStorage.getItem(highlightsStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [localNote, setLocalNote] = useState<string>(() => {
    try {
      return localStorage.getItem(noteStorageKey) || '';
    } catch {
      return '';
    }
  });
  const [highlightMode, setHighlightMode] = useState(false);
  const [noteOverlayOpen, setNoteOverlayOpen] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [zoomedImageUrl, setZoomedImageUrl] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(
    test.timerMinutes ? test.timerMinutes * 60 : null
  );

  // Screen Monitor Proctoring State
  const monitorConfig = test.screenMonitor || {
    enabled: false,
    requireFullscreen: false,
    maxViolations: 0,
  };
  const [violations, setViolations] = useState<ProctoringViolation[]>([]);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    Boolean(document.fullscreenElement)
  );

  const violationsRef = useRef<ProctoringViolation[]>([]);
  const awayStartRef = useRef<number | null>(null);
  const lastTabHideRef = useRef<number>(0);
  const lastViolationStampRef = useRef<number>(0);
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

  useEffect(() => {
    let active = true;
    const loadImages = async () => {
      const resolved: Record<string, string> = {};
      for (const img of test.images) {
        const url = await resolveMediaUrl(
          img.url,
          img.indexedDbKey,
          img.mediaAssetId
        );
        if (url) resolved[img.id] = url;
      }
      if (active) setImageUrls(resolved);
    };
    void loadImages();
    return () => {
      active = false;
    };
  }, [test.images]);

  // Persist highlights and notes strictly on the student's device (never in database)
  useEffect(() => {
    try {
      localStorage.setItem(highlightsStorageKey, JSON.stringify(highlights));
    } catch {
      // ignore storage quota failures
    }
  }, [highlights, highlightsStorageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(noteStorageKey, localNote);
    } catch {
      // ignore storage quota failures
    }
  }, [localNote, noteStorageKey]);

  const performSubmit = useCallback(
    (overrideViolations?: ProctoringViolation[]) => {
      if (submitting) return;
      setSubmitting(true);
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      const finalViolations = overrideViolations || violationsRef.current;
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
        // Stored locally on the student's device only; never saved to database
        highlights: [],
        results: graded.results,
        rawScore: graded.rawScore,
        totalPoints: graded.totalPoints,
        scaledScore: graded.scaledScore,
        maxScale: test.maxScale,
        ieltsHalfBandRounding: test.ieltsHalfBandRounding,
        gradingStatus: graded.gradingStatus,
        elapsedSeconds,
        violationCount: finalViolations.length,
        violations: finalViolations,
        submittedAt: new Date().toISOString(),
      };
      onSubmitted(submission);
    },
    [
      submitting,
      test,
      answers,
      user,
      flaggedIds,
      elapsedSeconds,
      onSubmitted,
    ]
  );

  const logViolation = useCallback(
    (type: ViolationType, awayMs = 0) => {
      if (!monitorConfig.enabled || hasAutoSubmittedRef.current) return;
      const nowMs = Date.now();
      if (
        (type === 'window_blur' || type === 'tab_switch') &&
        nowMs - lastViolationStampRef.current < 350
      ) {
        return;
      }
      lastViolationStampRef.current = nowMs;

      const entry: ProctoringViolation = {
        type,
        timestamp: new Date().toISOString(),
        awayMs,
      };

      const nextList = [...violationsRef.current, entry];
      violationsRef.current = nextList;
      setViolations(nextList);

      const count = nextList.length;
      const maxV = monitorConfig.maxViolations;
      const suffix = maxV > 0 ? ` (${count}/${maxV})` : ` (${count})`;
      setWarningMessage(`${VIOLATION_LABEL[type]}${suffix}`);

      if (maxV > 0 && count >= maxV) {
        hasAutoSubmittedRef.current = true;
        setTimeout(() => performSubmit(nextList), 150);
      }
    },
    [monitorConfig.enabled, monitorConfig.maxViolations, performSubmit]
  );

  // Screen Monitor Event Listeners
  useEffect(() => {
    if (!hasStarted || !monitorConfig.enabled) return;

    const handleVisibility = () => {
      if (document.hidden) {
        awayStartRef.current = Date.now();
        lastTabHideRef.current = Date.now();
        logViolation('tab_switch', 0);
      } else if (awayStartRef.current !== null) {
        const away = Date.now() - awayStartRef.current;
        awayStartRef.current = null;
        if (violationsRef.current.length > 0) {
          const updated = [...violationsRef.current];
          const lastIdx = updated.length - 1;
          updated[lastIdx] = { ...updated[lastIdx], awayMs: away };
          violationsRef.current = updated;
          setViolations(updated);
        }
      }
    };

    const handleBlur = () => {
      if (Date.now() - lastTabHideRef.current < 400) return;
      awayStartRef.current = Date.now();
      logViolation('window_blur', 0);
    };

    const handleFocus = () => {
      if (awayStartRef.current !== null) {
        const away = Date.now() - awayStartRef.current;
        awayStartRef.current = null;
        if (violationsRef.current.length > 0) {
          const updated = [...violationsRef.current];
          const lastIdx = updated.length - 1;
          updated[lastIdx] = { ...updated[lastIdx], awayMs: away };
          violationsRef.current = updated;
          setViolations(updated);
        }
      }
    };

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active && monitorConfig.requireFullscreen && !submitting) {
        logViolation('fullscreen_exit', 0);
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [
    hasStarted,
    monitorConfig.enabled,
    monitorConfig.requireFullscreen,
    submitting,
    logViolation,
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

  const handleBeginExam = () => {
    if (monitorConfig.enabled && monitorConfig.requireFullscreen) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
    setHasStarted(true);
  };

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
    setCurrentQuestionId(questionId);
    setNavigatorOpen(false);
    setTimeout(() => {
      const el = document.getElementById(`question-card-${questionId}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const handleHighlightSelection = useCallback((sectionId: string): boolean => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return false;
    const anchorEl =
      selection.anchorNode instanceof Element
        ? selection.anchorNode
        : selection.anchorNode?.parentElement;
    if (anchorEl?.closest('input, textarea')) return false;
    const selectedText = selection.toString().trim();
    if (selectedText.length < 2) return false;
    setHighlights((prev) => {
      if (
        prev.some((h) => h.sectionId === sectionId && h.quote === selectedText)
      ) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `hl-${Date.now()}`,
          sectionId,
          quote: selectedText,
        },
      ];
    });
    selection.removeAllRanges();
    return true;
  }, []);

  const answeredCount = navItems.filter(
    (item) => (answers[item.slotId] || '').trim().length > 0
  ).length;
  const progressPct =
    navItems.length > 0
      ? Math.round((answeredCount / navItems.length) * 100)
      : 0;

  const currentSection: ExamSection | undefined =
    test.sections[activeSectionIdx];

  const currentSectionHighlights = useMemo(
    () =>
      currentSection
        ? highlights.filter((h) => h.sectionId === currentSection.id)
        : [],
    [highlights, currentSection]
  );

  const activeTrack = useMemo(() => {
    if (!currentSection) return undefined;
    if (currentSection.audioTrackId) {
      return test.audioTracks.find((t) => t.id === currentSection.audioTrackId);
    }
    if (
      currentSection.layoutType === 'listening' &&
      test.audioTracks.length > 0
    ) {
      return test.audioTracks[0];
    }
    return undefined;
  }, [currentSection, test.audioTracks]);

  // Pre-Test Lobby
  if (!hasStarted) {
    const hasAudio = test.audioTracks.length > 0;
    return (
      <div className="min-h-screen bg-[#DEDBD2] py-12 px-6">
        <div className="max-w-xl mx-auto bg-white border border-[#DEDBD2] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5 border-b border-[#DEDBD2] pb-4">
            <div className="text-xs font-semibold text-[#4A5759]/75">
              {test.category} · {test.teacherName}
            </div>
            <h1 className="text-2xl font-bold text-[#4A5759]">{test.title}</h1>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-xl">
              <div className="text-xs text-[#4A5759]/80">Sections</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#4A5759]">
                {test.sections.length}
              </div>
            </div>
            <div className="p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-xl">
              <div className="text-xs text-[#4A5759]/80">Items</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#4A5759]">
                {navItems.length}
              </div>
            </div>
            <div className="p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-xl">
              <div className="text-xs text-[#4A5759]/80">Timer</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#4A5759]">
                {test.timerMinutes ? `${test.timerMinutes}m` : 'None'}
              </div>
            </div>
            <div className="p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-xl">
              <div className="text-xs text-[#4A5759]/80">Scale</div>
              <div className="text-lg font-bold font-mono tabular-nums text-[#4A5759]">
                /{test.maxScale}
              </div>
            </div>
          </div>

          {hasAudio ? (
            <div className="p-4 bg-[#F7E1D7] border border-[#DEDBD2] rounded-xl flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-[#4A5759] flex items-center gap-1.5">
                  <Headphones className="w-4 h-4" />
                  Audio Check
                </div>
                <div className="text-xs text-[#4A5759]/80">
                  {test.listeningMode === 'strict'
                    ? 'Strict Mode · Single Pass'
                    : 'Practice Mode'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {soundTested ? (
                  <CheckCircle2 className="w-4 h-4 text-[#4A5759]" />
                ) : null}
                <button
                  type="button"
                  onClick={handleTestSound}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Test Sound
                </button>
              </div>
            </div>
          ) : null}

          {monitorConfig.enabled ? (
            <div className="p-3.5 bg-[#EDAFB8]/35 border border-[#EDAFB8] rounded-xl flex items-center justify-between gap-3 text-xs text-[#4A5759]">
              <span className="inline-flex items-center gap-1.5 font-bold">
                <Shield className="w-4 h-4" />
                Screen Monitor On
              </span>
              <span className="font-mono text-[#4A5759]">
                {monitorConfig.requireFullscreen ? 'Fullscreen · ' : ''}
                {monitorConfig.maxViolations > 0
                  ? `Limit: ${monitorConfig.maxViolations}`
                  : 'Log Only'}
              </span>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-4 pt-2">
            <button
              type="button"
              onClick={onExit}
              className="px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              onClick={handleBeginExam}
              className="px-6 py-2.5 text-sm font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg transition-colors cursor-pointer"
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
    const isCurrent = currentQuestionId === q.id;
    const currentAns = answers[q.id] || '';
    const mapImage = q.imageId
      ? test.images.find((im) => im.id === q.imageId)
      : undefined;

    const wordCount = countWords(currentAns);
    const exceedsWordLimit =
      typeof q.wordLimit === 'number' &&
      q.wordLimit > 0 &&
      wordCount > q.wordLimit;

    return (
      <div
        key={q.id}
        id={`question-card-${q.id}`}
        onClick={() => setCurrentQuestionId(q.id)}
        onFocusCapture={() => setCurrentQuestionId(q.id)}
        className={`bg-white border rounded-xl p-5 space-y-4 transition-colors ${
          isFlagged
            ? 'border-[#EDAFB8]'
            : isCurrent
              ? 'border-[#4A5759]'
              : 'border-[#DEDBD2]'
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5759]/75">
              <span className="font-mono font-bold text-[#4A5759]">
                Q{q.number}
              </span>
              <span aria-hidden="true">·</span>
              <span>{q.points} pt</span>
              {q.wordLimitText ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#4A5759]">
                    {q.wordLimitText}
                  </span>
                </>
              ) : null}
            </div>
            <p className="text-sm font-medium text-[#4A5759] leading-relaxed whitespace-pre-line select-text">
              {renderFormattedInline(
                q.prompt,
                currentSectionHighlights,
                `q-${q.id}-prompt`
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={() => toggleFlag(q.id)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border shrink-0 transition-colors cursor-pointer ${
              isFlagged
                ? 'bg-[#EDAFB8] text-[#4A5759] border-[#EDAFB8]'
                : 'bg-[#F7E1D7]/70 text-[#4A5759] border-[#DEDBD2] hover:bg-[#EDAFB8]/50'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
            {isFlagged ? 'Flagged' : 'Flag'}
          </button>
        </div>

        {mapImage ? (
          <div className="bg-[#F7E1D7]/55 border border-[#DEDBD2] rounded-lg p-3">
            <ResolvedImage
              image={mapImage}
              src={imageUrls[mapImage.id]}
              alt={`Diagram Q${q.number}`}
              className="max-h-80 w-full object-contain mx-auto rounded"
            />
          </div>
        ) : null}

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
              const romanHeadingMatch =
                q.type === 'matching_headings'
                  ? /^([ivx]+)\s+—\s+(.+)$/i.exec(opt.trim())
                  : null;
              const upperOpt = opt.trim().toUpperCase();
              const isBoolPair =
                q.options!.length === 2 &&
                (upperOpt === 'TRUE' ||
                  upperOpt === 'FALSE' ||
                  upperOpt === 'YES' ||
                  upperOpt === 'NO');
              const badgeText = romanHeadingMatch
                ? romanHeadingMatch[1].toLowerCase()
                : isBoolPair
                  ? upperOpt[0]
                  : String.fromCharCode(65 + oIdx);
              const displayOptionText = romanHeadingMatch
                ? romanHeadingMatch[2]
                : opt;
              return (
                <button
                  key={oIdx}
                  type="button"
                  onClick={() => setAnswer(q.id, opt)}
                  className={`w-full text-left px-4 py-2.5 rounded-lg border text-sm transition-colors flex items-center gap-3 cursor-pointer ${
                    selected
                      ? 'bg-[#F7E1D7] border-[#4A5759] text-[#4A5759] font-semibold'
                      : 'bg-white border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]/60'
                  }`}
                >
                  <span
                    className={`min-w-6 h-6 px-1.5 rounded-full border flex items-center justify-center text-xs font-mono shrink-0 ${
                      selected
                        ? 'bg-[#4A5759] border-[#4A5759] text-white'
                        : 'border-[#4A5759]/45 text-[#4A5759]'
                    }`}
                  >
                    {badgeText}
                  </span>
                  <span className="select-text">
                    {renderFormattedInline(
                      displayOptionText,
                      currentSectionHighlights,
                      `q-${q.id}-opt-${oIdx}`
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {q.type === 'gap_fill' ? (
          <div className="space-y-1.5">
            <input
              id={`question-input-${q.id}`}
              type="text"
              value={currentAns}
              onChange={(e) => setAnswer(q.id, e.target.value)}
              placeholder="Answer..."
              className={`w-full px-3.5 py-2.5 text-sm text-[#4A5759] bg-white border rounded-lg placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 ${
                exceedsWordLimit
                  ? 'border-[#EDAFB8] focus:ring-[#EDAFB8]'
                  : 'border-[#DEDBD2] focus:ring-[#B0C4B1] focus:border-[#4A5759]'
              }`}
            />
            {typeof q.wordLimit === 'number' ? (
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#4A5759]/75 font-mono tabular-nums">
                  {wordCount}/{q.wordLimit} words
                </span>
                {exceedsWordLimit ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8] text-[#4A5759] font-semibold">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Limit: {q.wordLimit}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {q.type === 'form_table' && q.tableRows ? (
          <div className="overflow-x-auto border border-[#DEDBD2] rounded-lg">
            <table className="w-full text-sm border-collapse">
              <tbody>
                {q.tableRows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className={
                      rIdx === 0 && row.cells.some((c) => c.isHeader)
                        ? 'bg-[#F7E1D7] border-b border-[#DEDBD2]'
                        : 'border-b border-[#DEDBD2] last:border-b-0'
                    }
                  >
                    {row.cells.map((cell, cIdx) => {
                      if (cell.isHeader) {
                        return (
                          <th
                            key={cIdx}
                            className="text-left px-4 py-2.5 text-xs font-bold text-[#4A5759] border-r border-[#DEDBD2] last:border-r-0"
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
                            className="px-4 py-3 text-[#4A5759] border-r border-[#DEDBD2] last:border-r-0 align-top"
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
                                className={`px-2.5 py-1 text-sm font-medium text-[#4A5759] bg-white border rounded-md min-w-[130px] placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 ${
                                  bExceeds
                                    ? 'border-[#EDAFB8] focus:ring-[#EDAFB8]'
                                    : 'border-[#DEDBD2] focus:ring-[#B0C4B1] focus:border-[#4A5759]'
                                }`}
                              />
                              {segments[1] ? <span>{segments[1]}</span> : null}
                            </div>
                            {bExceeds ? (
                              <div className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8] text-xs text-[#4A5759] font-semibold">
                                <AlertTriangle className="w-3 h-3" />
                                {bWords}/{limit} words
                              </div>
                            ) : null}
                          </td>
                        );
                      }

                      return (
                        <td
                          key={cIdx}
                          className="px-4 py-3 text-[#4A5759]/85 font-medium border-r border-[#DEDBD2] last:border-r-0 select-text"
                        >
                          {renderFormattedInline(
                            cell.text,
                            currentSectionHighlights,
                            `q-${q.id}-cell-${rIdx}-${cIdx}`
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {q.type === 'sentence_rewrite' ? (
          <div className="space-y-2.5">
            {(q.rewriteKeyword || q.rewriteStarter) && (
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#4A5759] bg-[#F7E1D7] border border-[#DEDBD2] rounded-lg px-3.5 py-2">
                {q.rewriteKeyword ? (
                  <span>
                    Keyword:{' '}
                    <span className="font-mono font-bold text-[#4A5759]">
                      {q.rewriteKeyword}
                    </span>
                  </span>
                ) : null}
                {q.rewriteStarter ? (
                  <span>
                    Start:{' '}
                    <span className="font-semibold text-[#4A5759]">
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
                q.rewriteStarter ? `${q.rewriteStarter} ...` : 'Rewrite...'
              }
              className="w-full px-3.5 py-2.5 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759] select-text"
            />
          </div>
        ) : null}

        {q.type === 'writing' ? (
          <div className="space-y-2">
            <textarea
              rows={12}
              value={currentAns}
              onChange={(e) => setAnswer(q.id, e.target.value)}
              placeholder="Write your response here..."
              className="w-full min-h-[260px] px-4 py-3 text-[15px] leading-relaxed text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759] resize-y select-text"
            />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A5759]/80">
              <span className="font-mono tabular-nums font-semibold text-[#4A5759]">
                {wordCount} {wordCount === 1 ? 'word' : 'words'}
                {q.minWords && q.wordLimit
                  ? ` · Range ${q.minWords}–${q.wordLimit}`
                  : q.recommendedWords
                    ? ` / ${q.recommendedWords} target`
                    : ''}
              </span>
              {wordCount > 0 &&
              typeof q.minWords === 'number' &&
              wordCount < q.minWords ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8]/75 text-[#4A5759] font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Min {q.minWords}w
                </span>
              ) : typeof q.wordLimit === 'number' && wordCount > q.wordLimit ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8] text-[#4A5759] font-semibold">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Max {q.wordLimit}w
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const renderWritingSplitView = (sec: ExamSection) => {
    const writingQuestions = sec.questions;
    const otherQuestions = sec.questions.filter((q) => q.type !== 'writing');
    const tasksToShow =
      otherQuestions.length === 0
        ? writingQuestions
        : writingQuestions.filter((q) => q.type === 'writing');

    return (
      <div className="space-y-8">
        {tasksToShow.map((q) => {
          const isFlagged = flaggedIds.includes(q.id);
          const currentAns = answers[q.id] || '';
          const wCount = countWords(currentAns);
          const taskImage = q.imageId
            ? test.images.find((im) => im.id === q.imageId)
            : undefined;
          const taskImageUrl = q.imageId ? imageUrls[q.imageId] : undefined;
          const minWords = q.minWords;
          const maxWords = q.wordLimit;
          const targetWords = q.recommendedWords;
          const hasRange =
            typeof minWords === 'number' &&
            minWords > 0 &&
            typeof maxWords === 'number' &&
            maxWords > 0;
          const underMin =
            wCount > 0 && typeof minWords === 'number' && wCount < minWords;
          const overMax = typeof maxWords === 'number' && wCount > maxWords;
          const inRange = hasRange
            ? wCount >= minWords! && wCount <= maxWords!
            : typeof targetWords === 'number' &&
              targetWords > 0 &&
              wCount >= targetWords;

          return (
            <div
              key={q.id}
              id={`question-card-${q.id}`}
              onClick={() => setCurrentQuestionId(q.id)}
              onFocusCapture={() => setCurrentQuestionId(q.id)}
              className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
            >
              {/* Left side: Writing topic + optional image */}
              <div
                className={`lg:col-span-5 bg-white border border-[#DEDBD2] rounded-xl p-6 space-y-4 lg:sticky ${
                  activeTrack ? 'lg:top-20' : 'lg:top-6'
                } lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto select-text`}
              >
                <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#DEDBD2]">
                  <div className="flex items-center gap-2 text-xs text-[#4A5759]">
                    <span className="font-mono font-bold">
                      Task {q.number}
                    </span>
                    {hasRange ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[#4A5759]/80">
                          {minWords}–{maxWords}w
                        </span>
                      </>
                    ) : targetWords ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[#4A5759]/80">
                          Target {targetWords}w
                        </span>
                      </>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleFlag(q.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border shrink-0 transition-colors cursor-pointer ${
                      isFlagged
                        ? 'bg-[#EDAFB8] text-[#4A5759] border-[#EDAFB8]'
                        : 'bg-[#F7E1D7]/70 text-[#4A5759] border-[#DEDBD2] hover:bg-[#EDAFB8]/50'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    {isFlagged ? 'Flagged' : 'Flag'}
                  </button>
                </div>

                <div className="text-[15px] leading-relaxed text-[#4A5759] whitespace-pre-wrap">
                  {renderFormattedInline(
                    q.prompt,
                    currentSectionHighlights,
                    `w-${q.id}-prompt`
                  )}
                </div>

                {taskImage ? (
                  <div className="bg-[#F7E1D7]/45 border border-[#DEDBD2] rounded-xl p-3 space-y-2">
                    <ResolvedImage
                      image={taskImage}
                      src={taskImageUrl}
                      alt={`Writing prompt Q${q.number}`}
                      onClick={() => {
                        if (taskImageUrl) setZoomedImageUrl(taskImageUrl);
                      }}
                      className="w-full max-h-[380px] object-contain mx-auto rounded-lg bg-white cursor-zoom-in"
                    />
                    {taskImageUrl ? (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setZoomedImageUrl(taskImageUrl)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4A5759]/80 hover:text-[#4A5759] cursor-pointer"
                        >
                          <Maximize2 className="w-3 h-3" />
                          Zoom
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Right side: Writing editor + word counter underneath */}
              <div className="lg:col-span-7 bg-white border border-[#DEDBD2] rounded-xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#DEDBD2]">
                  <span className="text-xs font-bold text-[#4A5759]">
                    Response · Task {q.number}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[#4A5759]/75">
                    {q.points} pts
                  </span>
                </div>

                <textarea
                  rows={16}
                  value={currentAns}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                  placeholder="Write your essay or response here..."
                  className="w-full min-h-[360px] px-4 py-3 text-[15px] leading-relaxed text-[#4A5759] bg-white border border-[#DEDBD2] rounded-xl placeholder:text-[#4A5759]/40 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759] resize-y select-text"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#DEDBD2]/70">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-md text-xs font-mono tabular-nums font-bold ${
                        overMax || underMin
                          ? 'bg-[#EDAFB8]/75 text-[#4A5759]'
                          : inRange
                            ? 'bg-[#B0C4B1]/65 text-[#4A5759]'
                            : 'bg-[#F7E1D7]/70 text-[#4A5759]'
                      }`}
                    >
                      {wCount} {wCount === 1 ? 'word' : 'words'}
                    </span>
                    {hasRange ? (
                      <span className="text-xs font-mono tabular-nums text-[#4A5759]/75">
                        / {minWords}–{maxWords} words
                      </span>
                    ) : targetWords ? (
                      <span className="text-xs font-mono tabular-nums text-[#4A5759]/75">
                        / {targetWords} target
                      </span>
                    ) : null}
                    {underMin ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8]/65 text-xs font-semibold text-[#4A5759]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Under min ({minWords}w)
                      </span>
                    ) : overMax ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDAFB8] text-xs font-semibold text-[#4A5759]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Over max ({maxWords}w)
                      </span>
                    ) : inRange && hasRange ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B0C4B1]/55 text-xs font-semibold text-[#4A5759]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        In range
                      </span>
                    ) : null}
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-[#4A5759]/60">
                    {currentAns.length} chars
                  </span>
                </div>
              </div>
            </div>
          );
        })}

        {otherQuestions.length > 0 && tasksToShow.length < writingQuestions.length ? (
          <div className="max-w-3xl mx-auto space-y-4">
            {otherQuestions.map((q) => renderQuestionCard(q))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div
      className={`h-screen overflow-hidden bg-[#DEDBD2] flex flex-col ${
        monitorConfig.enabled ? 'select-none' : ''
      }`}
      onContextMenu={(e) => {
        if (monitorConfig.enabled) {
          e.preventDefault();
          logViolation('context_menu', 0);
        }
      }}
      onCopy={(e) => {
        if (monitorConfig.enabled) {
          e.preventDefault();
          logViolation('copy_paste', 0);
        }
      }}
      onCut={(e) => {
        if (monitorConfig.enabled) {
          e.preventDefault();
          logViolation('copy_paste', 0);
        }
      }}
      onPaste={(e) => {
        if (monitorConfig.enabled) {
          e.preventDefault();
          logViolation('copy_paste', 0);
        }
      }}
    >
      {/* Top Bar */}
      <header className="relative z-30 shrink-0 bg-[#4A5759] text-white border-b border-[#DEDBD2]/30">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-white truncate">
              {test.title}
            </div>
            <div className="flex items-center gap-3 mt-1">
              <div className="w-32 h-1.5 bg-[#DEDBD2]/35 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#B0C4B1] transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="text-xs font-mono tabular-nums text-[#F7E1D7]">
                {answeredCount}/{navItems.length}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {monitorConfig.enabled ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#EDAFB8] text-[#4A5759] text-xs font-semibold">
                <Shield className="w-3.5 h-3.5 text-[#4A5759]" />
                Monitor On
                {violations.length > 0 ? (
                  <span className="font-mono tabular-nums font-bold text-[#4A5759]">
                    · {violations.length}
                    {monitorConfig.maxViolations > 0
                      ? `/${monitorConfig.maxViolations}`
                      : ''}
                  </span>
                ) : null}
              </span>
            ) : null}

            {remainingSeconds !== null ? (
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-mono font-bold tabular-nums ${
                  remainingSeconds <= 60
                    ? 'bg-[#EDAFB8] text-[#4A5759]'
                    : remainingSeconds <= 300
                      ? 'bg-[#EDAFB8]/80 text-[#4A5759]'
                      : 'bg-[#F7E1D7] text-[#4A5759]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {formatDuration(remainingSeconds)}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setNavigatorOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#F7E1D7] border border-[#DEDBD2]/45 hover:border-[#F7E1D7] rounded-lg cursor-pointer"
            >
              <Grid className="w-3.5 h-3.5" />
              Grid
            </button>

            <button
              type="button"
              onClick={() => setShowSubmitModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#F7E1D7] rounded-lg cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Submit
            </button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* Immediate Violation Warning Banner */}
      {warningMessage ? (
        <div className="bg-[#EDAFB8] border-b border-[#4A5759]/25 px-6 py-2.5">
          <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="inline-flex items-center gap-2 font-bold text-[#4A5759]">
              <AlertTriangle className="w-4 h-4" />
              {warningMessage}
            </span>
            <div className="flex items-center gap-2">
              {monitorConfig.requireFullscreen && !isFullscreen ? (
                <button
                  type="button"
                  onClick={() =>
                    document.documentElement.requestFullscreen?.().catch(() => {})
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-white bg-[#4A5759] rounded cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  Fullscreen
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setWarningMessage(null)}
                className="text-[#4A5759] hover:underline font-semibold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      ) : monitorConfig.enabled &&
        monitorConfig.requireFullscreen &&
        !isFullscreen ? (
        <div className="bg-[#F7E1D7] border-b border-[#DEDBD2] px-6 py-2">
          <div className="max-w-[1360px] mx-auto flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold text-[#4A5759]">
              Fullscreen required
            </span>
            <button
              type="button"
              onClick={() =>
                document.documentElement.requestFullscreen?.().catch(() => {})
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-white bg-[#4A5759] rounded cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              Enter Fullscreen
            </button>
          </div>
        </div>
      ) : null}

      {/* Question Navigator */}
      {navigatorOpen ? (
        <div className="bg-white border-b border-[#DEDBD2] px-6 py-4">
          <div className="max-w-[1360px] mx-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#4A5759]">
                Navigator
              </span>
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#4A5759]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#4A5759]" />
                  Current
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#B0C4B1]" />
                  Answered
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#EDAFB8]" />
                  Flagged
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#DEDBD2] border border-[#4A5759]/40" />
                  Unanswered
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {navItems.map((item) => {
                const isAnswered =
                  (answers[item.slotId] || '').trim().length > 0;
                const isFlagged = flaggedIds.includes(item.questionId);
                const isCurrent = currentQuestionId === item.questionId;
                return (
                  <button
                    key={item.slotId}
                    type="button"
                    onClick={() =>
                      jumpToQuestion(item.sectionIndex, item.questionId)
                    }
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                      isCurrent
                        ? 'bg-[#4A5759] border-[#4A5759] text-white'
                        : isFlagged
                          ? 'bg-[#EDAFB8] border-[#EDAFB8] text-[#4A5759]'
                          : isAnswered
                            ? 'bg-[#B0C4B1] border-[#B0C4B1] text-[#4A5759]'
                            : 'bg-white border-[#4A5759]/40 text-[#4A5759] hover:bg-[#F7E1D7]'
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

      {activeTrack && currentSection ? (
        <AudioPlayerBar
          track={activeTrack}
          sectionTitle={currentSection.title}
          startTime={currentSection.audioStartTime}
          mode={test.listeningMode}
        />
      ) : null}

      {test.sections.length > 1 ? (
        <div className="bg-[#F7E1D7] border-b border-[#DEDBD2] px-6 py-2">
          <div className="max-w-[1360px] mx-auto flex items-center gap-2 overflow-x-auto">
            {test.sections.map((sec, idx) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  setActiveSectionIdx(idx);
                  setCurrentQuestionId(
                    test.sections[idx]?.questions[0]?.id || null
                  );
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeSectionIdx === idx
                    ? 'bg-[#4A5759] text-white'
                    : 'text-[#4A5759] hover:bg-white/70'
                }`}
              >
                {sec.title}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <main
        className="flex-1 max-w-[1360px] w-full mx-auto px-6 pt-6 pb-16"
        onMouseUp={() => {
          if (highlightMode && currentSection) {
            handleHighlightSelection(currentSection.id);
          }
        }}
        onTouchEnd={() => {
          if (highlightMode && currentSection) {
            handleHighlightSelection(currentSection.id);
          }
        }}
      >
        {currentSection ? (
          <>
            <div className="mb-5">
              <h2 className="text-lg font-bold text-[#4A5759]">
                {currentSection.title}
              </h2>
              {currentSection.instructions ? (
                <p className="text-xs text-[#4A5759]/80 mt-0.5 select-text">
                  {renderFormattedInline(
                    currentSection.instructions,
                    currentSectionHighlights,
                    `sec-${currentSection.id}-inst`
                  )}
                </p>
              ) : null}
            </div>

            {currentSection.layoutType === 'writing' ||
            currentSection.questions.some((q) => q.type === 'writing') ? (
              renderWritingSplitView(currentSection)
            ) : (currentSection.layoutType === 'reading' ||
                currentSection.layoutType === 'cloze') &&
              (currentSection.passageText || '').trim().length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div
                  className={`lg:col-span-6 bg-white border border-[#DEDBD2] rounded-xl p-6 lg:sticky ${
                    activeTrack ? 'lg:top-20' : 'lg:top-6'
                  } lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto select-text`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-[#DEDBD2]">
                    <h3 className="text-base font-bold text-[#4A5759]">
                      {currentSection.passageTitle || 'Passage'}
                    </h3>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleHighlightSelection(currentSection.id)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#EDAFB8]/60 rounded-md cursor-pointer"
                      >
                        <Highlighter className="w-3.5 h-3.5" />
                        Highlight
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
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#4A5759]/80 hover:text-[#4A5759] cursor-pointer"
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
                        setCurrentQuestionId(qId);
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
              <div className="max-w-3xl mx-auto space-y-5">
                {currentSection.questions.map((q, qIdx) => {
                  const prevQ =
                    qIdx > 0 ? currentSection.questions[qIdx - 1] : null;
                  const showGroupHeader = Boolean(
                    q.groupId &&
                      q.groupId !== prevQ?.groupId &&
                      (q.groupTitle || q.groupPassageText)
                  );
                  return (
                    <React.Fragment key={q.id}>
                      {showGroupHeader ? (
                        <div className="space-y-3 pt-2">
                          {q.groupTitle ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#F7E1D7] border border-[#DEDBD2] rounded-xl">
                              <h3 className="text-sm font-bold text-[#4A5759]">
                                {q.groupTitle}
                              </h3>
                              {q.groupWordLimitText ? (
                                <span className="px-2 py-0.5 text-[11px] font-mono font-semibold text-[#4A5759] bg-white/80 border border-[#DEDBD2] rounded">
                                  {q.groupWordLimitText}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          {q.groupPassageText ? (
                            <div className="bg-white border border-[#DEDBD2] rounded-xl p-5 select-text">
                              {renderPassageWithHighlightsAndBlanks(
                                q.groupPassageText,
                                highlights.filter(
                                  (h) => h.sectionId === currentSection.id
                                ),
                                answers,
                                currentSection.questions,
                                (qId) => {
                                  setCurrentQuestionId(qId);
                                  const el = document.getElementById(
                                    `question-card-${qId}`
                                  );
                                  el?.scrollIntoView({
                                    behavior: 'smooth',
                                    block: 'center',
                                  });
                                  const inputEl = document.getElementById(
                                    `question-input-${qId}`
                                  ) as HTMLInputElement | null;
                                  if (inputEl) {
                                    window.setTimeout(
                                      () => inputEl.focus({ preventScroll: true }),
                                      220
                                    );
                                  }
                                }
                              )}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                      {renderQuestionCard(q)}
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            <div className="mt-8 pt-6 border-t border-[#4A5759]/20 flex items-center justify-between">
              <button
                type="button"
                disabled={activeSectionIdx === 0}
                onClick={() => {
                  const nextIdx = Math.max(0, activeSectionIdx - 1);
                  setActiveSectionIdx(nextIdx);
                  setCurrentQuestionId(
                    test.sections[nextIdx]?.questions[0]?.id || null
                  );
                }}
                className="px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                Previous
              </button>
              {activeSectionIdx < test.sections.length - 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = Math.min(
                      test.sections.length - 1,
                      activeSectionIdx + 1
                    );
                    setActiveSectionIdx(nextIdx);
                    setCurrentQuestionId(
                      test.sections[nextIdx]?.questions[0]?.id || null
                    );
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
                >
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSubmitModal(true)}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
                >
                  Submit
                </button>
              )}
            </div>
          </>
        ) : null}
      </main>
      </div>

      {/* Floating Study Toolbar (scaled up 200%) */}
      <div
        role="toolbar"
        aria-label="Local study tools"
        className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 h-8 inline-flex items-center gap-3 px-5 rounded-full bg-white/90 backdrop-blur-md ring-1 ring-[#4A5759]/20 shadow-md"
      >
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (currentSection && handleHighlightSelection(currentSection.id)) {
              return;
            }
            setHighlightMode((prev) => !prev);
          }}
          title={
            highlightMode
              ? 'Highlight mode active (select text to highlight)'
              : 'Highlight selected text or toggle highlight mode'
          }
          className={`h-full inline-flex items-center gap-2 px-3 rounded-full text-sm leading-none font-semibold tracking-tight transition-colors cursor-pointer ${
            highlightMode
              ? 'bg-[#EDAFB8]/75 text-[#4A5759]'
              : 'text-[#4A5759] hover:bg-[#F7E1D7]/70'
          }`}
        >
          <Highlighter className="w-5 h-5 shrink-0" />
          <span>Highlight</span>
        </button>

        {currentSection && currentSectionHighlights.length > 0 ? (
          <button
            type="button"
            onClick={() =>
              setHighlights((prev) =>
                prev.filter((h) => h.sectionId !== currentSection.id)
              )
            }
            title="Clear local highlights in this section"
            aria-label="Clear local highlights"
            className="h-full inline-flex items-center px-2 rounded-full text-[#4A5759]/75 hover:text-[#4A5759] hover:bg-[#F7E1D7]/70 transition-colors cursor-pointer"
          >
            <Eraser className="w-5 h-5 shrink-0" />
          </button>
        ) : null}

        <span aria-hidden="true" className="w-px h-4 bg-[#4A5759]/20" />

        <button
          type="button"
          onClick={() => setNoteOverlayOpen((prev) => !prev)}
          title="Open local scratchpad note"
          className={`h-full inline-flex items-center gap-2 px-3 rounded-full text-sm leading-none font-semibold tracking-tight transition-colors cursor-pointer ${
            noteOverlayOpen
              ? 'bg-[#B0C4B1]/70 text-[#4A5759]'
              : 'text-[#4A5759] hover:bg-[#F7E1D7]/70'
          }`}
        >
          <StickyNote className="w-5 h-5 shrink-0" />
          <span>Note</span>
          {localNote.trim().length > 0 ? (
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-full bg-[#4A5759]"
            />
          ) : null}
        </button>
      </div>

      {/* Local-Only Floating Note Overlay */}
      {noteOverlayOpen ? (
        <div
          role="dialog"
          aria-label="Local scratchpad note"
          className="fixed bottom-14 right-4 sm:right-6 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-white/95 backdrop-blur-xl ring-1 ring-[#4A5759]/15 shadow-2xl overflow-hidden select-text"
        >
          <div className="px-3.5 py-2.5 bg-[#F7E1D7]/75 border-b border-[#DEDBD2] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <StickyNote className="w-3.5 h-3.5 text-[#4A5759] shrink-0" />
              <span className="text-xs font-bold text-[#4A5759]">Notes</span>
              <span className="text-[10px] font-medium text-[#4A5759]/65 truncate">
                Device only
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {localNote.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setLocalNote('')}
                  className="text-[11px] font-semibold text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
                >
                  Clear
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setNoteOverlayOpen(false)}
                aria-label="Close note overlay"
                className="p-0.5 rounded-full text-[#4A5759]/75 hover:text-[#4A5759] hover:bg-[#DEDBD2]/50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={localNote}
            onChange={(e) => setLocalNote(e.target.value)}
            placeholder="Write notes here (saved locally on your device)..."
            className="w-full p-3.5 text-sm text-[#4A5759] bg-transparent resize-y focus:outline-none placeholder:text-[#4A5759]/40 select-text"
          />

          <div className="px-3.5 py-1.5 bg-[#DEDBD2]/25 border-t border-[#DEDBD2]/70 flex items-center justify-between text-[10px] text-[#4A5759]/70">
            <span>Saved locally</span>
            <span className="font-mono tabular-nums">
              {localNote.length} chars
            </span>
          </div>
        </div>
      ) : null}

      {showSubmitModal ? (
        <div className="fixed inset-0 z-50 bg-[#4A5759]/50 flex items-center justify-center p-4">
          <div className="bg-white border border-[#DEDBD2] rounded-2xl max-w-sm w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#4A5759]">
                Submit Exam?
              </h3>
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="text-[#4A5759]/75 hover:text-[#4A5759] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs font-mono tabular-nums text-[#4A5759]">
              {answeredCount}/{navItems.length} answered
              {flaggedIds.length > 0 ? ` · ${flaggedIds.length} flagged` : ''}
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#F7E1D7]/80 border border-[#DEDBD2] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => performSubmit()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {zoomedImageUrl ? (
        <div
          onClick={() => setZoomedImageUrl(null)}
          className="fixed inset-0 z-50 bg-[#4A5759]/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full bg-white rounded-2xl p-4 border border-[#DEDBD2]"
          >
            <button
              type="button"
              onClick={() => setZoomedImageUrl(null)}
              aria-label="Close zoomed image"
              className="absolute top-3 right-3 p-1.5 rounded-lg bg-[#F7E1D7] text-[#4A5759] hover:bg-[#EDAFB8] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={zoomedImageUrl}
              alt="Prompt visual"
              referrerPolicy="no-referrer"
              className="w-full max-h-[80vh] object-contain mx-auto rounded"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
};
