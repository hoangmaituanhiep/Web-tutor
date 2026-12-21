import React, { useState } from 'react';
import {
  Check,
  Copy,
  Headphones,
  Image as ImageIcon,
  Link2,
  Loader2,
  Plus,
  Save,
  Share2,
  Shield,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  fileToBase64,
  formatByteSize,
  getMediaBlobFromIndexedDb,
  isVercelBlobUrl,
  resolveMediaUrl,
  uploadExamMedia,
  validateAndBuildUrlDiagramImage,
} from '../services/mediaStore';
import { ResolvedImage } from './ResolvedImage';
import type {
  AudioTrack,
  DiagramImage,
  ExamQuestion,
  ExamSection,
  ExamTest,
  FormTableRow,
  ListeningMode,
  QuestionType,
  SectionLayoutType,
  TestCategory,
  WritingRubricMode,
} from '../types/exam';
import { createDefaultWritingRubric } from '../utils/writingDiff';

interface TeacherExamEditorProps {
  initialDraft: ExamTest;
  useDemoMode: boolean;
  onSaveTest: (test: ExamTest) => Promise<ExamTest>;
  onBackToDashboard: () => void;
}

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  mcq: 'MCQ',
  cloze_mcq: 'Cloze MCQ',
  tfng: 'TFNG',
  ynng: 'YNNG',
  matching_headings: 'Matching',
  gap_fill: 'Gap-Fill',
  form_table: 'Form / Table',
  map_labeling: 'Map Label',
  sentence_rewrite: 'Rewrite',
  writing: 'Writing',
};

export const TeacherExamEditor: React.FC<TeacherExamEditorProps> = ({
  initialDraft,
  useDemoMode,
  onSaveTest,
  onBackToDashboard,
}) => {
  const [draft, setDraft] = useState<ExamTest>({
    ...initialDraft,
    screenMonitor: initialDraft.screenMonitor || {
      enabled: false,
      requireFullscreen: false,
      maxViolations: 3,
    },
  });
  const [saving, setSaving] = useState(false);
  const [aiCleanupLoading, setAiCleanupLoading] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(
    initialDraft.published
      ? `${window.location.origin}/?testId=${initialDraft.id}`
      : null
  );
  const [copied, setCopied] = useState(false);
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [questionUrlInputs, setQuestionUrlInputs] = useState<
    Record<string, string>
  >({});
  const [attachingUrl, setAttachingUrl] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [audioHelperLoading, setAudioHelperLoading] = useState<string | null>(
    null
  );
  const [replacingTrackId, setReplacingTrackId] = useState<string | null>(null);
  const [suggestedTimestamps, setSuggestedTimestamps] = useState<
    Array<{ label: string; startTimeSeconds: number; summary: string }>
  >([]);
  const [transcriptOutput, setTranscriptOutput] = useState<string | null>(null);

  const updateDraft = (patch: Partial<ExamTest>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleFallbackParseWithAi = async () => {
    if (!draft.rawSourceText?.trim()) return;
    setError(null);
    setAiCleanupLoading(true);
    try {
      const resp = await apiFetch('/api/ai/parse-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textContent: draft.rawSourceText,
          fileName: 'markdown-cleanup.md',
          category: draft.category,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI parse failed.');
      }
      const parsedSections: ExamSection[] = Array.isArray(data.sections)
        ? data.sections
        : [];
      updateDraft({
        sections: parsedSections,
        hasAnswerKey: Boolean(data.hasAnswerKey),
        parsedLocallyZeroQuota: false,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI parse failed.');
    } finally {
      setAiCleanupLoading(false);
    }
  };

  const updateSection = (secId: string, patch: Partial<ExamSection>) => {
    setDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((s) =>
        s.id === secId ? { ...s, ...patch } : s
      ),
    }));
  };

  const addSection = () => {
    const idx = draft.sections.length + 1;
    const isWriting = draft.category === 'Writing';
    const newSec: ExamSection = {
      id: `sec-${Date.now()}-${idx}`,
      title: isWriting ? `Task ${idx}` : `Section ${idx}`,
      instructions: isWriting ? 'Write your response.' : 'Answer all items.',
      layoutType: isWriting ? 'writing' : 'focused',
      questions: [],
    };
    updateDraft({ sections: [...draft.sections, newSec] });
  };

  const removeSection = (secId: string) => {
    updateDraft({
      sections: draft.sections.filter((s) => s.id !== secId),
    });
  };

  const addQuestion = (secId: string, qType: QuestionType = 'mcq') => {
    const sec = draft.sections.find((s) => s.id === secId);
    if (!sec) return;

    const allQuestions = draft.sections.flatMap((s) => s.questions);
    const nextNum =
      allQuestions.reduce((max, q) => Math.max(max, q.number), 0) + 1;

    const baseQ: ExamQuestion = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      number: nextNum,
      type: qType,
      prompt:
        qType === 'writing'
          ? 'Write an essay or response on the topic.'
          : qType === 'sentence_rewrite'
            ? 'Original: "..."'
            : qType === 'form_table'
              ? 'Complete table.'
              : 'Question prompt',
      points:
        qType === 'writing'
          ? Math.max(1, draft.maxScale || 9)
          : qType === 'sentence_rewrite'
            ? 2
            : 1,
      answerKey: '',
    };

    if (qType === 'writing') {
      baseQ.recommendedWords = 250;
      baseQ.writingRubric = createDefaultWritingRubric(
        'single',
        Math.max(1, draft.maxScale || 9)
      );
    }

    if (qType === 'mcq' || qType === 'cloze_mcq' || qType === 'map_labeling') {
      baseQ.options = ['Option A', 'Option B', 'Option C', 'Option D'];
    } else if (qType === 'tfng') {
      baseQ.options = ['TRUE', 'FALSE', 'NOT GIVEN'];
    } else if (qType === 'ynng') {
      baseQ.options = ['YES', 'NO', 'NOT GIVEN'];
    } else if (qType === 'matching_headings') {
      baseQ.options = ['i. Heading A', 'ii. Heading B', 'iii. Heading C'];
    } else if (qType === 'gap_fill') {
      baseQ.wordLimit = 2;
      baseQ.wordLimitText = 'NO MORE THAN TWO WORDS';
    } else if (qType === 'form_table') {
      baseQ.wordLimit = 2;
      baseQ.wordLimitText = 'NO MORE THAN TWO WORDS AND/OR A NUMBER';
      baseQ.tableRows = [
        {
          cells: [
            { text: 'Item', isHeader: true },
            { text: 'Details', isHeader: true },
          ],
        },
        {
          cells: [
            { text: 'Detail 1' },
            {
              text: '{{blank_1}}',
              blankId: `blank_${Date.now()}`,
              blankNumber: nextNum,
              answerKey: '',
              wordLimit: 2,
            },
          ],
        },
      ];
    }

    updateSection(secId, { questions: [...sec.questions, baseQ] });
  };

  const updateQuestion = (
    secId: string,
    qId: string,
    patch: Partial<ExamQuestion>
  ) => {
    const sec = draft.sections.find((s) => s.id === secId);
    if (!sec) return;
    updateSection(secId, {
      questions: sec.questions.map((q) =>
        q.id === qId ? { ...q, ...patch } : q
      ),
    });
  };

  const removeQuestion = (secId: string, qId: string) => {
    const sec = draft.sections.find((s) => s.id === secId);
    if (!sec) return;
    updateSection(secId, {
      questions: sec.questions.filter((q) => q.id !== qId),
    });
  };

  const handleAddAudioFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setMediaNotice(null);
    try {
      const added: AudioTrack[] = [];
      let warningMsg: string | undefined;
      for (const file of Array.from(files)) {
        const key = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const stored = await uploadExamMedia(file, 'audio', key, useDemoMode);
        if (stored.warning) warningMsg = stored.warning;
        added.push({
          id: key,
          label: file.name.replace(/\.(mp3|wav|m4a)$/i, ''),
          url: stored.url,
          indexedDbKey: stored.indexedDbKey,
          sourceType:
            stored.sourceType === 'blob' || stored.sourceType === 'url'
              ? stored.sourceType
              : 'local',
          sizeBytes: stored.sizeBytes,
          fileName: file.name,
          mimeType: stored.mimeType || file.type || 'audio/mpeg',
        });
      }
      if (warningMsg) setMediaNotice(warningMsg);
      updateDraft({ audioTracks: [...draft.audioTracks, ...added] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio upload failed.');
    }
  };

  const handleReplaceAudioFile = async (
    trackId: string,
    files: FileList | null
  ) => {
    const file = files?.[0];
    if (!file) return;
    setReplacingTrackId(trackId);
    setError(null);
    setMediaNotice(null);
    try {
      const key = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const stored = await uploadExamMedia(file, 'audio', key, useDemoMode);
      if (stored.warning) setMediaNotice(stored.warning);
      setDraft((prev) => ({
        ...prev,
        audioTracks: prev.audioTracks.map((t) =>
          t.id === trackId
            ? {
                ...t,
                url: stored.url,
                indexedDbKey: stored.indexedDbKey,
                sourceType:
                  stored.sourceType === 'blob' || stored.sourceType === 'url'
                    ? stored.sourceType
                    : 'local',
                sizeBytes: stored.sizeBytes,
                fileName: file.name,
                mimeType: stored.mimeType || file.type || 'audio/mpeg',
              }
            : t
        ),
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio replace failed.');
    } finally {
      setReplacingTrackId(null);
    }
  };

  const handleRemoveAudioTrack = (trackId: string) => {
    setDraft((prev) => ({
      ...prev,
      audioTracks: prev.audioTracks.filter((t) => t.id !== trackId),
      sections: prev.sections.map((sec) =>
        sec.audioTrackId === trackId ? { ...sec, audioTrackId: undefined } : sec
      ),
    }));
  };

  const handleAddImageFile = async (
    files: FileList | null,
    linkTarget?: { secId: string; qId: string }
  ) => {
    if (!files || files.length === 0) return;
    setError(null);
    setMediaNotice(null);
    try {
      const added: DiagramImage[] = [];
      let warningMsg: string | undefined;
      for (const file of Array.from(files)) {
        const key = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const stored = await uploadExamMedia(file, 'images', key, useDemoMode);
        if (stored.warning) warningMsg = stored.warning;
        added.push({
          id: key,
          label: file.name.replace(/\.(png|jpe?g|webp|gif)$/i, ''),
          url: stored.url,
          indexedDbKey: stored.indexedDbKey,
          mediaAssetId: stored.mediaAssetId,
          sourceType:
            stored.sourceType === 'firestore' || stored.sourceType === 'url'
              ? stored.sourceType
              : 'local',
          sizeBytes: stored.sizeBytes,
          fileName: file.name,
          mimeType: stored.mimeType || file.type || 'image/png',
        });
      }
      if (warningMsg) setMediaNotice(warningMsg);
      setDraft((prev) => ({
        ...prev,
        images: [...prev.images, ...added],
        sections:
          linkTarget && added[0]
            ? prev.sections.map((s) =>
                s.id === linkTarget.secId
                  ? {
                      ...s,
                      questions: s.questions.map((q) =>
                        q.id === linkTarget.qId
                          ? { ...q, imageId: added[0].id }
                          : q
                      ),
                    }
                  : s
              )
            : prev.sections,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    }
  };

  const handleAddImageUrl = async (
    rawUrl: string,
    linkTarget?: { secId: string; qId: string }
  ) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    setError(null);
    setMediaNotice(null);
    setAttachingUrl(true);
    try {
      const urlImage = await validateAndBuildUrlDiagramImage(trimmed);
      setDraft((prev) => ({
        ...prev,
        images: [...prev.images, urlImage],
        sections: linkTarget
          ? prev.sections.map((s) =>
              s.id === linkTarget.secId
                ? {
                    ...s,
                    questions: s.questions.map((q) =>
                      q.id === linkTarget.qId
                        ? { ...q, imageId: urlImage.id }
                        : q
                    ),
                  }
                : s
            )
          : prev.sections,
      }));
      if (linkTarget) {
        setQuestionUrlInputs((prev) => ({ ...prev, [linkTarget.qId]: '' }));
      } else {
        setMediaUrlInput('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid image URL.');
    } finally {
      setAttachingUrl(false);
    }
  };

  const handleRemoveDraftImage = (imgId: string) => {
    setDraft((prev) => ({
      ...prev,
      images: prev.images.filter((im) => im.id !== imgId),
      sections: prev.sections.map((sec) => ({
        ...sec,
        questions: sec.questions.map((q) =>
          q.imageId === imgId ? { ...q, imageId: undefined } : q
        ),
      })),
    }));
  };

  const runAudioHelper = async (
    track: AudioTrack,
    mode: 'transcribe' | 'timestamps'
  ) => {
    setError(null);
    setAudioHelperLoading(`${track.id}-${mode}`);
    try {
      let blob: Blob | null = null;
      if (track.indexedDbKey) {
        blob = await getMediaBlobFromIndexedDb(track.indexedDbKey);
      }
      if (!blob) {
        const url = await resolveMediaUrl(track.url, track.indexedDbKey);
        if (!url) throw new Error('Audio unavailable.');
        const fetched = await fetch(url);
        blob = await fetched.blob();
      }
      const audioBase64 = await fileToBase64(blob);

      const resp = await apiFetch('/api/ai/audio-helper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType: track.mimeType || blob.type || 'audio/wav',
          mode,
          sectionTitles: draft.sections.map((s) => s.title),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Audio helper failed.');
      }
      if (mode === 'transcribe') {
        setTranscriptOutput(data.transcript || '');
      } else {
        setSuggestedTimestamps(
          Array.isArray(data.timestamps) ? data.timestamps : []
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio Helper failed.');
    } finally {
      setAudioHelperLoading(null);
    }
  };

  const handleSave = async (publish: boolean) => {
    setError(null);
    setSaving(true);
    try {
      const toSave: ExamTest = {
        ...draft,
        published: publish ? true : draft.published,
      };
      const saved = await onSaveTest(toSave);
      setDraft(saved);
      if (saved.published) {
        setPublishedUrl(`${window.location.origin}/?testId=${saved.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const copyShareUrl = () => {
    if (!publishedUrl) return;
    navigator.clipboard.writeText(publishedUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const inputClass =
    'px-3 py-2 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]';

  return (
    <div className="max-w-[1240px] mx-auto px-6 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#4A5759]/20 pb-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-[#4A5759]">
            {draft.title || 'Exam Editor'}
          </h1>
          {draft.parsedLocallyZeroQuota ? (
            <span className="px-2.5 py-1 text-xs font-mono font-semibold bg-[#B0C4B1] text-[#4A5759] rounded-md">
              0 AI Quota
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {draft.rawSourceText ? (
            <button
              type="button"
              disabled={aiCleanupLoading}
              onClick={handleFallbackParseWithAi}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer"
            >
              {aiCleanupLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Parse with AI
            </button>
          ) : null}
          <button
            type="button"
            onClick={onBackToDashboard}
            className="px-3.5 py-2 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/50 border border-[#DEDBD2] rounded-lg cursor-pointer"
          >
            Dashboard
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Share2 className="w-3.5 h-3.5" />
            )}
            Publish
          </button>
        </div>
      </div>

      {publishedUrl ? (
        <div className="bg-[#F7E1D7] border border-[#B0C4B1] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-bold text-[#4A5759]">Share Link</div>
            <div className="text-xs font-mono text-[#4A5759]/85 truncate">
              {publishedUrl}
            </div>
          </div>
          <button
            type="button"
            onClick={copyShareUrl}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 rounded-lg shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Copied
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy Link
              </>
            )}
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="p-3 bg-[#EDAFB8]/35 border border-[#EDAFB8] rounded-lg text-xs font-medium text-[#4A5759]">
          {error}
        </div>
      ) : null}

      {/* Settings Strip */}
      <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-[#4A5759] mb-1">
            Title
          </label>
          <input
            type="text"
            value={draft.title}
            onChange={(e) => updateDraft({ title: e.target.value })}
            className={`w-full ${inputClass}`}
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#4A5759] mb-1">
            Category
          </label>
          <select
            value={draft.category}
            onChange={(e) =>
              updateDraft({ category: e.target.value as TestCategory })
            }
            className={`w-full ${inputClass}`}
          >
            <option value="General English">General English</option>
            <option value="IELTS Reading">IELTS Reading</option>
            <option value="IELTS Listening">IELTS Listening</option>
            <option value="Writing">Writing</option>
            <option value="Mixed">Mixed</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#4A5759] mb-1">
            Timer (min)
          </label>
          <input
            type="number"
            min={0}
            value={draft.timerMinutes ?? 0}
            onChange={(e) => {
              const val = Number(e.target.value);
              updateDraft({ timerMinutes: val > 0 ? val : null });
            }}
            className={`w-full font-mono tabular-nums ${inputClass}`}
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#4A5759] mb-1">
            Max Scale
          </label>
          <input
            type="number"
            step="0.5"
            min={1}
            value={draft.maxScale}
            onChange={(e) => updateDraft({ maxScale: Number(e.target.value) })}
            className={`w-full font-mono tabular-nums ${inputClass}`}
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#4A5759] mb-1">
            Audio Mode
          </label>
          <select
            value={draft.listeningMode}
            onChange={(e) =>
              updateDraft({ listeningMode: e.target.value as ListeningMode })
            }
            className={`w-full ${inputClass}`}
          >
            <option value="strict">Strict Exam</option>
            <option value="practice">Practice</option>
          </select>
        </div>

        <div className="flex flex-col justify-center gap-2 pt-2">
          <label className="flex items-center gap-2 text-xs font-semibold text-[#4A5759] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.ieltsHalfBandRounding}
              onChange={(e) =>
                updateDraft({ ieltsHalfBandRounding: e.target.checked })
              }
              className="accent-[#4A5759] w-4 h-4 cursor-pointer"
            />
            IELTS 0.5 Rounding
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-[#4A5759] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.hasAnswerKey}
              onChange={(e) => updateDraft({ hasAnswerKey: e.target.checked })}
              className="accent-[#4A5759] w-4 h-4 cursor-pointer"
            />
            Auto-Grade Key
          </label>
        </div>

        {/* Screen Monitor Controls */}
        <div className="p-3 bg-[#F7E1D7] border border-[#DEDBD2] rounded-lg space-y-2">
          <label className="flex items-center justify-between text-xs font-bold text-[#4A5759] cursor-pointer">
            <span className="inline-flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" />
              Screen Monitor
            </span>
            <input
              type="checkbox"
              checked={draft.screenMonitor.enabled}
              onChange={(e) =>
                updateDraft({
                  screenMonitor: {
                    ...draft.screenMonitor,
                    enabled: e.target.checked,
                  },
                })
              }
              className="accent-[#4A5759] w-4 h-4 cursor-pointer"
            />
          </label>

          {draft.screenMonitor.enabled ? (
            <div className="space-y-1.5 pt-1 border-t border-[#DEDBD2]">
              <label className="flex items-center justify-between text-xs text-[#4A5759] cursor-pointer">
                <span>Require Fullscreen</span>
                <input
                  type="checkbox"
                  checked={draft.screenMonitor.requireFullscreen}
                  onChange={(e) =>
                    updateDraft({
                      screenMonitor: {
                        ...draft.screenMonitor,
                        requireFullscreen: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#4A5759] w-3.5 h-3.5 cursor-pointer"
                />
              </label>
              <div className="flex items-center justify-between text-xs text-[#4A5759]">
                <span>Max violations</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={draft.screenMonitor.maxViolations}
                  onChange={(e) =>
                    updateDraft({
                      screenMonitor: {
                        ...draft.screenMonitor,
                        maxViolations: Math.max(0, Number(e.target.value) || 0),
                      },
                    })
                  }
                  className="w-14 px-2 py-0.5 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Media & Audio Helper */}
      <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Headphones className="w-4 h-4 text-[#4A5759]" />
            <h2 className="text-sm font-bold text-[#4A5759]">
              Media &amp; Audio Helper
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer">
              + Audio
              <input
                type="file"
                multiple
                accept=".mp3,.wav,.m4a,audio/*"
                onChange={(e) => {
                  void handleAddAudioFile(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
            <label className="px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/50 rounded-lg cursor-pointer">
              + Map Image
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={(e) => {
                  void handleAddImageFile(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="url"
            value={mediaUrlInput}
            onChange={(e) => setMediaUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleAddImageUrl(mediaUrlInput);
              }
            }}
            placeholder="Or paste https:// image URL..."
            className="flex-1 px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
          />
          <button
            type="button"
            disabled={attachingUrl || !mediaUrlInput.trim()}
            onClick={() => void handleAddImageUrl(mediaUrlInput)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/60 border border-[#DEDBD2] disabled:opacity-50 rounded-lg cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5" />
            Attach URL
          </button>
        </div>

        {mediaNotice ? (
          <div className="p-2.5 bg-[#F7E1D7] border border-[#EDAFB8] rounded-lg text-xs font-medium text-[#4A5759]">
            {mediaNotice}
          </div>
        ) : null}

        {draft.audioTracks.length > 0 ? (
          <div className="space-y-2">
            {draft.audioTracks.map((track) => (
              <div
                key={track.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-lg"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <input
                    type="text"
                    value={track.label}
                    onChange={(e) =>
                      updateDraft({
                        audioTracks: draft.audioTracks.map((t) =>
                          t.id === track.id
                            ? { ...t, label: e.target.value }
                            : t
                        ),
                      })
                    }
                    className="px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                  />
                  <span className="text-xs text-[#4A5759]/75 truncate">
                    {track.fileName}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-semibold text-[#4A5759] rounded shrink-0 ${
                      track.sourceType === 'blob' || isVercelBlobUrl(track.url)
                        ? 'bg-[#B0C4B1]'
                        : 'bg-[#EDAFB8]'
                    }`}
                  >
                    {track.sourceType === 'blob' || isVercelBlobUrl(track.url)
                      ? 'Cloud'
                      : 'Local'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={audioHelperLoading !== null}
                    onClick={() => runAudioHelper(track, 'transcribe')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] hover:bg-[#B0C4B1]/40 rounded-lg cursor-pointer"
                  >
                    {audioHelperLoading === `${track.id}-transcribe` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Transcribe
                  </button>
                  <button
                    type="button"
                    disabled={audioHelperLoading !== null}
                    onClick={() => runAudioHelper(track, 'timestamps')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] hover:bg-[#B0C4B1]/40 rounded-lg cursor-pointer"
                  >
                    {audioHelperLoading === `${track.id}-timestamps` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Timestamps
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer">
                    {replacingTrackId === track.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    Replace
                    <input
                      type="file"
                      disabled={replacingTrackId !== null}
                      accept=".mp3,.wav,.m4a,audio/*"
                      onChange={(e) => {
                        void handleReplaceAudioFile(track.id, e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleRemoveAudioTrack(track.id)}
                    className="p-1.5 text-[#4A5759] hover:bg-[#EDAFB8] rounded-lg cursor-pointer"
                    aria-label="Remove audio track"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {transcriptOutput !== null ? (
          <div className="p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#4A5759]">
                Transcript
              </span>
              <button
                type="button"
                onClick={() => setTranscriptOutput(null)}
                className="text-xs text-[#4A5759] hover:underline cursor-pointer"
              >
                Close
              </button>
            </div>
            <textarea
              rows={4}
              value={transcriptOutput}
              onChange={(e) => setTranscriptOutput(e.target.value)}
              className="w-full p-2 text-xs font-mono text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
            />
          </div>
        ) : null}

        {suggestedTimestamps.length > 0 ? (
          <div className="p-3 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-lg space-y-2">
            <div className="text-xs font-bold text-[#4A5759]">Timestamps</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {suggestedTimestamps.map((ts, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-2 p-2 bg-white border border-[#DEDBD2] rounded text-xs text-[#4A5759]"
                >
                  <div>
                    <span className="font-mono font-bold text-[#4A5759]">
                      {ts.startTimeSeconds}s
                    </span>{' '}
                    · {ts.label}
                  </div>
                  {draft.sections[i] ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateSection(draft.sections[i].id, {
                          audioStartTime: ts.startTimeSeconds,
                        })
                      }
                      className="px-2 py-1 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] rounded hover:bg-[#B0C4B1]/85 shrink-0 cursor-pointer"
                    >
                      Apply
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {draft.images.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {draft.images.map((img) => (
              <div
                key={img.id}
                className="p-2 bg-[#F7E1D7]/60 border border-[#DEDBD2] rounded-lg space-y-1.5"
              >
                <ResolvedImage
                  image={img}
                  alt={img.label}
                  className="w-full h-16 object-contain bg-white rounded"
                  fallbackClassName="w-full h-16 rounded bg-[#EDAFB8]/20 border border-[#EDAFB8] flex items-center justify-center text-[10px] text-[#4A5759]"
                />
                <div className="flex items-center justify-between gap-1 text-xs text-[#4A5759]">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{img.label}</div>
                    <div className="text-[10px] font-mono tabular-nums text-[#4A5759]/70">
                      {img.sourceType === 'url'
                        ? 'URL'
                        : formatByteSize(img.sizeBytes) || 'Saved'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveDraftImage(img.id)}
                    className="p-1 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer shrink-0"
                    aria-label="Remove image"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Sections Editor */}
      <div className="space-y-5">
        {draft.sections.map((sec, secIdx) => (
          <section
            key={sec.id}
            className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 bg-[#F7E1D7] rounded-lg">
              <div className="flex items-center gap-3 flex-1 min-w-[240px]">
                <span className="text-xs font-mono font-bold text-[#4A5759]">
                  S{secIdx + 1}
                </span>
                <input
                  type="text"
                  value={sec.title}
                  onChange={(e) =>
                    updateSection(sec.id, { title: e.target.value })
                  }
                  className="flex-1 px-3 py-1.5 text-sm font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={sec.layoutType}
                  onChange={(e) =>
                    updateSection(sec.id, {
                      layoutType: e.target.value as SectionLayoutType,
                    })
                  }
                  className="px-2.5 py-1.5 text-xs font-medium text-[#4A5759] border border-[#DEDBD2] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                >
                  <option value="listening">Listening</option>
                  <option value="reading">Split Reading</option>
                  <option value="cloze">Split Cloze</option>
                  <option value="writing">Writing Split</option>
                  <option value="focused">Focused</option>
                </select>

                {sec.layoutType === 'listening' && draft.audioTracks.length > 0 ? (
                  <>
                    <select
                      value={sec.audioTrackId || ''}
                      onChange={(e) =>
                        updateSection(sec.id, {
                          audioTrackId: e.target.value || undefined,
                        })
                      }
                      className="px-2.5 py-1.5 text-xs text-[#4A5759] border border-[#DEDBD2] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                    >
                      <option value="">No Track</option>
                      {draft.audioTracks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      placeholder="Start (s)"
                      value={sec.audioStartTime ?? 0}
                      onChange={(e) =>
                        updateSection(sec.id, {
                          audioStartTime: Number(e.target.value),
                        })
                      }
                      className="w-16 px-2 py-1.5 text-xs font-mono text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                    />
                  </>
                ) : null}

                <button
                  type="button"
                  onClick={() => removeSection(sec.id)}
                  className="p-1.5 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                  aria-label="Delete section"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {(sec.layoutType === 'reading' || sec.layoutType === 'cloze') && (
              <div className="space-y-2 p-3 bg-[#F7E1D7]/55 border border-[#DEDBD2] rounded-lg">
                <input
                  type="text"
                  value={sec.passageTitle || ''}
                  onChange={(e) =>
                    updateSection(sec.id, { passageTitle: e.target.value })
                  }
                  placeholder="Passage Title"
                  className="w-full px-3 py-1.5 text-sm font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
                <textarea
                  rows={5}
                  value={sec.passageText || ''}
                  onChange={(e) =>
                    updateSection(sec.id, { passageText: e.target.value })
                  }
                  placeholder="Passage text ({{1}}, {{2}} for blanks)..."
                  className="w-full px-3 py-2 text-xs leading-relaxed text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
              </div>
            )}

            <div className="space-y-3">
              {sec.questions.map((q) => (
                <div
                  key={q.id}
                  className="p-4 bg-[#DEDBD2]/35 border border-[#DEDBD2] rounded-xl space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs font-mono font-bold text-[#4A5759]">
                        Q{q.number}
                      </span>
                      <select
                        value={q.type}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            type: e.target.value as QuestionType,
                          })
                        }
                        className="px-2.5 py-1 text-xs font-medium text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      >
                        {Object.entries(QUESTION_TYPE_LABELS).map(
                          ([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          )
                        )}
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0.5}
                        step={0.5}
                        value={q.points}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            points: Number(e.target.value) || 1,
                          })
                        }
                        title="Points"
                        className="w-16 px-2 py-1 text-xs font-mono text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                      <button
                        type="button"
                        onClick={() => removeQuestion(sec.id, q.id)}
                        className="p-1 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                        aria-label="Delete question"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={q.prompt}
                    onChange={(e) =>
                      updateQuestion(sec.id, q.id, { prompt: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                  />

                  {(q.type === 'gap_fill' || q.type === 'form_table') && (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        value={q.wordLimit ?? 2}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            wordLimit: Number(e.target.value),
                          })
                        }
                        className="w-16 px-2 py-1 text-xs font-mono text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                      <input
                        type="text"
                        value={q.wordLimitText || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            wordLimitText: e.target.value,
                          })
                        }
                        placeholder="Word limit rule"
                        className="flex-1 min-w-[200px] px-2.5 py-1 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                    </div>
                  )}

                  {q.type === 'map_labeling' && (
                    <div className="space-y-2">
                      <select
                        value={q.imageId || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            imageId: e.target.value || undefined,
                          })
                        }
                        className="px-2.5 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      >
                        <option value="">Attach Image...</option>
                        {draft.images.map((img) => (
                          <option key={img.id} value={img.id}>
                            {img.label}
                          </option>
                        ))}
                      </select>
                      {q.imageId ? (
                        (() => {
                          const linked = draft.images.find(
                            (im) => im.id === q.imageId
                          );
                          return linked ? (
                            <ResolvedImage
                              image={linked}
                              alt={linked.label}
                              className="max-h-28 object-contain rounded border border-[#DEDBD2] bg-white p-1"
                              fallbackClassName="h-16 w-40 rounded bg-[#EDAFB8]/20 border border-[#EDAFB8] flex items-center justify-center text-[10px] text-[#4A5759]"
                            />
                          ) : null;
                        })()
                      ) : null}
                    </div>
                  )}

                  {q.type === 'sentence_rewrite' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={q.rewriteKeyword || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            rewriteKeyword: e.target.value,
                          })
                        }
                        placeholder="Keyword"
                        className="px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                      <input
                        type="text"
                        value={q.rewriteStarter || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            rewriteStarter: e.target.value,
                          })
                        }
                        placeholder="Starter"
                        className="px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                    </div>
                  )}

                  {(q.type === 'mcq' ||
                    q.type === 'cloze_mcq' ||
                    q.type === 'tfng' ||
                    q.type === 'ynng' ||
                    q.type === 'matching_headings' ||
                    q.type === 'map_labeling') && (
                    <textarea
                      rows={3}
                      value={(q.options || []).join('\n')}
                      onChange={(e) =>
                        updateQuestion(sec.id, q.id, {
                          options: e.target.value.split('\n'),
                        })
                      }
                      placeholder="Options (1 per line)"
                      className="w-full px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                    />
                  )}

                  {q.type === 'writing' ? (
                    <div className="space-y-3 bg-white border border-[#DEDBD2] rounded-lg p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-1.5">
                          <label className="text-xs font-semibold text-[#4A5759]">
                            Target
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={q.recommendedWords ?? 0}
                            onChange={(e) =>
                              updateQuestion(sec.id, q.id, {
                                recommendedWords:
                                  Number(e.target.value) > 0
                                    ? Number(e.target.value)
                                    : undefined,
                              })
                            }
                            className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                          />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <label className="text-xs font-semibold text-[#4A5759]">
                            Min
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={q.minWords ?? 0}
                            onChange={(e) =>
                              updateQuestion(sec.id, q.id, {
                                minWords:
                                  Number(e.target.value) > 0
                                    ? Number(e.target.value)
                                    : undefined,
                              })
                            }
                            className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                          />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <label className="text-xs font-semibold text-[#4A5759]">
                            Max
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={q.wordLimit ?? 0}
                            onChange={(e) =>
                              updateQuestion(sec.id, q.id, {
                                wordLimit:
                                  Number(e.target.value) > 0
                                    ? Number(e.target.value)
                                    : undefined,
                              })
                            }
                            className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                          />
                        </div>

                        <select
                          value={q.imageId || ''}
                          onChange={(e) =>
                            updateQuestion(sec.id, q.id, {
                              imageId: e.target.value || undefined,
                            })
                          }
                          className="px-2.5 py-1 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                        >
                          <option value="">No Prompt Image</option>
                          {draft.images.map((img) => (
                            <option key={img.id} value={img.id}>
                              {img.label}
                            </option>
                          ))}
                        </select>

                        <label className="px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/50 rounded cursor-pointer">
                          + Upload Image
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              void handleAddImageFile(e.target.files, {
                                secId: sec.id,
                                qId: q.id,
                              });
                              e.target.value = '';
                            }}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="url"
                          value={questionUrlInputs[q.id] || ''}
                          onChange={(e) =>
                            setQuestionUrlInputs((prev) => ({
                              ...prev,
                              [q.id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAddImageUrl(
                                questionUrlInputs[q.id] || '',
                                { secId: sec.id, qId: q.id }
                              );
                            }
                          }}
                          placeholder="Or paste https:// image URL..."
                          className="flex-1 px-2.5 py-1 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                        />
                        <button
                          type="button"
                          disabled={
                            attachingUrl || !(questionUrlInputs[q.id] || '').trim()
                          }
                          onClick={() =>
                            void handleAddImageUrl(
                              questionUrlInputs[q.id] || '',
                              { secId: sec.id, qId: q.id }
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 disabled:opacity-50 rounded cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          <Link2 className="w-3 h-3" />
                          Attach URL
                        </button>
                      </div>

                      {q.imageId ? (
                        (() => {
                          const linked = draft.images.find(
                            (im) => im.id === q.imageId
                          );
                          return linked ? (
                            <ResolvedImage
                              image={linked}
                              alt={linked.label}
                              className="max-h-32 object-contain rounded border border-[#DEDBD2] bg-[#F7E1D7]/30 p-1"
                              fallbackClassName="h-16 w-40 rounded bg-[#EDAFB8]/20 border border-[#EDAFB8] flex items-center justify-center text-[10px] text-[#4A5759]"
                            />
                          ) : null;
                        })()
                      ) : null}

                      <div className="space-y-2 pt-2 border-t border-[#DEDBD2]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#4A5759]">
                            Rubric
                          </span>
                          <div className="flex items-center gap-1.5">
                            {(
                              [
                                ['single', 'Single'],
                                ['ielts', 'IELTS 4'],
                                ['custom', 'Custom'],
                              ] as const
                            ).map(([mode, label]) => {
                              const currentMode: WritingRubricMode =
                                q.writingRubric?.mode || 'single';
                              return (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() =>
                                    updateQuestion(sec.id, q.id, {
                                      writingRubric: createDefaultWritingRubric(
                                        mode,
                                        q.points || draft.maxScale || 9
                                      ),
                                    })
                                  }
                                  className={`px-2.5 py-1 text-xs font-semibold rounded border cursor-pointer ${
                                    currentMode === mode
                                      ? 'bg-[#4A5759] border-[#4A5759] text-white'
                                      : 'bg-white border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]'
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {q.writingRubric?.mode === 'custom' ? (
                          <div className="space-y-1.5 p-2.5 bg-[#F7E1D7]/45 rounded-lg">
                            {q.writingRubric.criteria.map((crit, cIdx) => (
                              <div
                                key={crit.id}
                                className="flex items-center gap-2"
                              >
                                <input
                                  type="text"
                                  value={crit.label}
                                  onChange={(e) => {
                                    const next = q.writingRubric!.criteria.map(
                                      (c, ci) =>
                                        ci === cIdx
                                          ? { ...c, label: e.target.value }
                                          : c
                                    );
                                    updateQuestion(sec.id, q.id, {
                                      writingRubric: {
                                        mode: 'custom',
                                        criteria: next,
                                      },
                                    });
                                  }}
                                  className="flex-1 px-2 py-1 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  step={0.5}
                                  value={crit.maxPoints}
                                  onChange={(e) => {
                                    const next = q.writingRubric!.criteria.map(
                                      (c, ci) =>
                                        ci === cIdx
                                          ? {
                                              ...c,
                                              maxPoints: Math.max(
                                                1,
                                                Number(e.target.value) || 1
                                              ),
                                            }
                                          : c
                                    );
                                    updateQuestion(sec.id, q.id, {
                                      writingRubric: {
                                        mode: 'custom',
                                        criteria: next,
                                      },
                                    });
                                  }}
                                  className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                                />
                                {q.writingRubric!.criteria.length > 1 ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next =
                                        q.writingRubric!.criteria.filter(
                                          (_, ci) => ci !== cIdx
                                        );
                                      updateQuestion(sec.id, q.id, {
                                        writingRubric: {
                                          mode: 'custom',
                                          criteria: next,
                                        },
                                      });
                                    }}
                                    className="p-1 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                                    aria-label="Remove criterion"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : null}
                              </div>
                            ))}
                            <button
                              type="button"
                              onClick={() => {
                                const next = [
                                  ...(q.writingRubric?.criteria || []),
                                  {
                                    id: `crit-${Date.now()}`,
                                    label: `Criterion ${(q.writingRubric?.criteria.length || 0) + 1}`,
                                    maxPoints: q.points || draft.maxScale || 9,
                                  },
                                ];
                                updateQuestion(sec.id, q.id, {
                                  writingRubric: {
                                    mode: 'custom',
                                    criteria: next,
                                  },
                                });
                              }}
                              className="text-xs font-semibold text-[#4A5759] hover:underline cursor-pointer"
                            >
                              + Criterion
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : q.type === 'form_table' && q.tableRows ? (
                    <div className="space-y-2 bg-white border border-[#DEDBD2] rounded-lg p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#4A5759]">
                          Table Rows
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const blankId = `blank_${Date.now()}`;
                            const newRow: FormTableRow = {
                              cells: [
                                { text: 'Label' },
                                {
                                  text: `{{${blankId}}}`,
                                  blankId,
                                  blankNumber: q.number,
                                  answerKey: '',
                                  wordLimit: q.wordLimit ?? 2,
                                },
                              ],
                            };
                            updateQuestion(sec.id, q.id, {
                              tableRows: [...(q.tableRows || []), newRow],
                            });
                          }}
                          className="text-xs font-semibold text-[#4A5759] hover:underline cursor-pointer"
                        >
                          + Row
                        </button>
                      </div>
                      {q.tableRows.map((row, rIdx) => (
                        <div
                          key={rIdx}
                          className="grid grid-cols-1 md:grid-cols-2 gap-2 p-2 bg-[#F7E1D7]/60 rounded border border-[#DEDBD2]"
                        >
                          {row.cells.map((cell, cIdx) => (
                            <div key={cIdx} className="space-y-1">
                              <input
                                type="text"
                                value={cell.text}
                                onChange={(e) => {
                                  const nextRows = (q.tableRows || []).map(
                                    (r, ri) =>
                                      ri === rIdx
                                        ? {
                                            cells: r.cells.map((c, ci) =>
                                              ci === cIdx
                                                ? { ...c, text: e.target.value }
                                                : c
                                            ),
                                          }
                                        : r
                                  );
                                  updateQuestion(sec.id, q.id, {
                                    tableRows: nextRows,
                                  });
                                }}
                                className="w-full px-2 py-1 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                              />
                              {cell.blankId ? (
                                <input
                                  type="text"
                                  value={cell.answerKey || ''}
                                  onChange={(e) => {
                                    const nextRows = (q.tableRows || []).map(
                                      (r, ri) =>
                                        ri === rIdx
                                          ? {
                                              cells: r.cells.map((c, ci) =>
                                                ci === cIdx
                                                  ? {
                                                      ...c,
                                                      answerKey: e.target.value,
                                                    }
                                                  : c
                                              ),
                                            }
                                          : r
                                    );
                                    updateQuestion(sec.id, q.id, {
                                      tableRows: nextRows,
                                    });
                                  }}
                                  placeholder="Key (15 / fifteen)"
                                  className="w-full px-2 py-1 text-xs font-mono text-[#4A5759] bg-white border border-[#B0C4B1] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                                />
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={q.answerKey || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            answerKey: e.target.value,
                          })
                        }
                        placeholder="Answer Key (e.g. 15 / fifteen)"
                        className="w-full px-3 py-1.5 text-xs font-mono text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                      <input
                        type="text"
                        value={q.explanation || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            explanation: e.target.value,
                          })
                        }
                        placeholder="Explanation"
                        className="w-full px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-2">
              {(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[]).map(
                (t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => addQuestion(sec.id, t)}
                    className="px-2.5 py-1 text-xs font-medium text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/60 rounded-md transition-colors cursor-pointer"
                  >
                    + {QUESTION_TYPE_LABELS[t]}
                  </button>
                )
              )}
            </div>
          </section>
        ))}

        <button
          type="button"
          onClick={addSection}
          className="w-full py-3 border-2 border-dashed border-[#4A5759]/40 hover:border-[#4A5759] hover:bg-[#F7E1D7]/60 rounded-xl text-xs font-semibold text-[#4A5759] flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Section
        </button>
      </div>
    </div>
  );
};
