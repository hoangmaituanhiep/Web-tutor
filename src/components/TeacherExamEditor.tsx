import React, { useState } from 'react';
import {
  Check,
  Copy,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Plus,
  Save,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  fileToBase64,
  getMediaBlobFromIndexedDb,
  resolveMediaUrl,
  uploadExamMedia,
} from '../services/mediaStore';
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
} from '../types/exam';

interface TeacherExamEditorProps {
  initialDraft: ExamTest;
  useDemoMode: boolean;
  onSaveTest: (test: ExamTest) => Promise<ExamTest>;
  onBackToDashboard: () => void;
}

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  mcq: 'Multiple Choice (MCQ)',
  cloze_mcq: 'Cloze Test (Inline MCQ)',
  tfng: 'True / False / Not Given',
  ynng: 'Yes / No / Not Given',
  matching_headings: 'Matching Headings',
  gap_fill: 'Gap-Fill / Short Answer',
  form_table: 'Form / Note / Table Completion',
  map_labeling: 'Map / Diagram Labeling',
  sentence_rewrite: 'Sentence Rewriting',
};

export const TeacherExamEditor: React.FC<TeacherExamEditorProps> = ({
  initialDraft,
  useDemoMode,
  onSaveTest,
  onBackToDashboard,
}) => {
  const [draft, setDraft] = useState<ExamTest>(initialDraft);
  const [saving, setSaving] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(
    initialDraft.published
      ? `${window.location.origin}/?testId=${initialDraft.id}`
      : null
  );
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [audioHelperLoading, setAudioHelperLoading] = useState<string | null>(
    null
  );
  const [suggestedTimestamps, setSuggestedTimestamps] = useState<
    Array<{ label: string; startTimeSeconds: number; summary: string }>
  >([]);
  const [transcriptOutput, setTranscriptOutput] = useState<string | null>(null);

  const updateDraft = (patch: Partial<ExamTest>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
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
    const newSec: ExamSection = {
      id: `sec-${Date.now()}-${idx}`,
      title: `Section ${idx}`,
      instructions: 'Answer all questions in this section.',
      layoutType: 'focused',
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
        qType === 'sentence_rewrite'
          ? 'Original: "Enter the original sentence here."'
          : qType === 'form_table'
            ? 'Complete the table below.'
            : 'Enter question prompt...',
      points: qType === 'sentence_rewrite' ? 2 : 1,
      answerKey: '',
    };

    if (qType === 'mcq' || qType === 'cloze_mcq' || qType === 'map_labeling') {
      baseQ.options = ['Option A', 'Option B', 'Option C', 'Option D'];
    } else if (qType === 'tfng') {
      baseQ.options = ['TRUE', 'FALSE', 'NOT GIVEN'];
    } else if (qType === 'ynng') {
      baseQ.options = ['YES', 'NO', 'NOT GIVEN'];
    } else if (qType === 'matching_headings') {
      baseQ.options = ['i. Heading one', 'ii. Heading two', 'iii. Heading three'];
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
            { text: 'Notes', isHeader: true },
          ],
        },
        {
          cells: [
            { text: 'Detail 1' },
            {
              text: 'Enter answer: {{blank_1}}',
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
    try {
      const added: AudioTrack[] = [];
      for (const file of Array.from(files)) {
        const key = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const stored = await uploadExamMedia(file, 'audio', key, useDemoMode);
        added.push({
          id: key,
          label: file.name.replace(/\.(mp3|wav|m4a)$/i, ''),
          url: stored.url,
          indexedDbKey: stored.indexedDbKey,
          fileName: file.name,
          mimeType: file.type || 'audio/mpeg',
        });
      }
      updateDraft({ audioTracks: [...draft.audioTracks, ...added] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload audio.');
    }
  };

  const handleAddImageFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    try {
      const added: DiagramImage[] = [];
      for (const file of Array.from(files)) {
        const key = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const stored = await uploadExamMedia(file, 'images', key, useDemoMode);
        added.push({
          id: key,
          label: file.name.replace(/\.(png|jpe?g|webp|gif)$/i, ''),
          url: stored.url,
          indexedDbKey: stored.indexedDbKey,
          fileName: file.name,
          mimeType: file.type || 'image/png',
        });
      }
      updateDraft({ images: [...draft.images, ...added] });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload image.');
    }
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
        if (!url) throw new Error('Audio source is unavailable.');
        const fetched = await fetch(url);
        blob = await fetched.blob();
      }
      const audioBase64 = await fileToBase64(blob);

      const resp = await fetch('/api/ai/audio-helper', {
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
        throw new Error(data.error || 'Audio helper request failed.');
      }
      if (mode === 'transcribe') {
        setTranscriptOutput(data.transcript || '');
      } else {
        setSuggestedTimestamps(
          Array.isArray(data.timestamps) ? data.timestamps : []
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'AI Audio Helper failed.'
      );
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
      setError(err instanceof Error ? err.message : 'Failed to save exam.');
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

  return (
    <div className="max-w-[1240px] mx-auto px-6 py-8 space-y-6">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-semibold text-indigo-600">
            Preview &amp; Edit Gate
          </p>
          <h1 className="text-2xl font-bold text-slate-900 mt-0.5">
            {draft.title || 'Untitled Assessment'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
          >
            Dashboard
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Share2 className="w-3.5 h-3.5" />
            )}
            Publish &amp; Generate Link
          </button>
        </div>
      </div>

      {publishedUrl ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-emerald-900">
              Exam Published &amp; Shareable Link Ready
            </div>
            <div className="text-xs font-mono text-emerald-800 truncate">
              {publishedUrl}
            </div>
          </div>
          <button
            type="button"
            onClick={copyShareUrl}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Copied Link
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
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {error}
        </div>
      ) : null}

      {/* Exam Settings Strip */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Exam Title
          </label>
          <input
            type="text"
            value={draft.title}
            onChange={(e) => updateDraft({ title: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Category
          </label>
          <select
            value={draft.category}
            onChange={(e) =>
              updateDraft({ category: e.target.value as TestCategory })
            }
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
          >
            <option value="General English">General English</option>
            <option value="IELTS Reading">IELTS Reading</option>
            <option value="IELTS Listening">IELTS Listening</option>
            <option value="Mixed">Mixed</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Timer (minutes, 0 = untimed)
          </label>
          <input
            type="number"
            min={0}
            value={draft.timerMinutes ?? 0}
            onChange={(e) => {
              const val = Number(e.target.value);
              updateDraft({ timerMinutes: val > 0 ? val : null });
            }}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Max Scale
          </label>
          <input
            type="number"
            step="0.5"
            min={1}
            value={draft.maxScale}
            onChange={(e) => updateDraft({ maxScale: Number(e.target.value) })}
            className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Listening Playback Mode
          </label>
          <select
            value={draft.listeningMode}
            onChange={(e) =>
              updateDraft({ listeningMode: e.target.value as ListeningMode })
            }
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
          >
            <option value="strict">Strict Exam Mode (Single Pass)</option>
            <option value="practice">Practice Mode (Seek + Speed)</option>
          </select>
        </div>

        <div className="flex items-center gap-2 pt-5">
          <input
            id="half-band-toggle"
            type="checkbox"
            checked={draft.ieltsHalfBandRounding}
            onChange={(e) =>
              updateDraft({ ieltsHalfBandRounding: e.target.checked })
            }
            className="accent-indigo-600 w-4 h-4 cursor-pointer"
          />
          <label
            htmlFor="half-band-toggle"
            className="text-xs font-medium text-slate-700 cursor-pointer"
          >
            IELTS 0.5 Half-Band Rounding
          </label>
        </div>

        <div className="flex items-center gap-4 pt-5">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.hasAnswerKey}
              onChange={(e) => updateDraft({ hasAnswerKey: e.target.checked })}
              className="accent-indigo-600 w-4 h-4"
            />
            Auto-Grade Key Attached
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.revealAnswersOnSubmit}
              onChange={(e) =>
                updateDraft({ revealAnswersOnSubmit: e.target.checked })
              }
              className="accent-indigo-600 w-4 h-4"
            />
            Reveal on Submit
          </label>
        </div>
      </section>

      {/* Media Assets & AI Audio Helper */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Headphones className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Audio Tracks, AI Audio Helper &amp; Diagram Images
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg cursor-pointer">
              + Add Audio
              <input
                type="file"
                multiple
                accept=".mp3,.wav,.m4a,audio/*"
                onChange={(e) => handleAddAudioFile(e.target.files)}
                className="hidden"
              />
            </label>
            <label className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">
              + Add Diagram/Map
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={(e) => handleAddImageFile(e.target.files)}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {draft.audioTracks.length > 0 ? (
          <div className="space-y-2.5">
            {draft.audioTracks.map((track) => (
              <div
                key={track.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg"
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
                    className="px-2.5 py-1 text-xs font-semibold bg-white border border-slate-200 rounded"
                  />
                  <span className="text-xs text-slate-500 truncate">
                    {track.fileName}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={audioHelperLoading !== null}
                    onClick={() => runAudioHelper(track, 'transcribe')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-lg cursor-pointer"
                  >
                    {audioHelperLoading === `${track.id}-transcribe` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Transcribe Audio
                  </button>
                  <button
                    type="button"
                    disabled={audioHelperLoading !== null}
                    onClick={() => runAudioHelper(track, 'timestamps')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg cursor-pointer"
                  >
                    {audioHelperLoading === `${track.id}-timestamps` ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Suggest Section Timestamps
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            No audio tracks attached. Upload audio if this exam includes
            listening tasks.
          </p>
        )}

        {transcriptOutput !== null ? (
          <div className="p-3.5 bg-indigo-50/50 border border-indigo-200 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-indigo-900">
                Gemini Audio Transcript
              </span>
              <button
                type="button"
                onClick={() => setTranscriptOutput(null)}
                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
            <textarea
              rows={4}
              value={transcriptOutput}
              onChange={(e) => setTranscriptOutput(e.target.value)}
              className="w-full p-2.5 text-xs font-mono bg-white border border-indigo-200 rounded"
            />
          </div>
        ) : null}

        {suggestedTimestamps.length > 0 ? (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="text-xs font-semibold text-slate-800">
              Suggested Listening Timestamps
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {suggestedTimestamps.map((ts, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-2 p-2 bg-white border border-slate-200 rounded text-xs"
                >
                  <div>
                    <span className="font-mono font-semibold text-indigo-700">
                      {ts.startTimeSeconds}s
                    </span>{' '}
                    · <span className="font-semibold">{ts.label}</span>
                    <div className="text-slate-500">{ts.summary}</div>
                  </div>
                  {draft.sections[i] ? (
                    <button
                      type="button"
                      onClick={() =>
                        updateSection(draft.sections[i].id, {
                          audioStartTime: ts.startTimeSeconds,
                        })
                      }
                      className="px-2 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 rounded hover:bg-indigo-100 shrink-0 cursor-pointer"
                    >
                      Apply to Sec {i + 1}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {draft.images.length > 0 ? (
          <div className="flex flex-wrap gap-3 pt-2">
            {draft.images.map((img) => (
              <div
                key={img.id}
                className="flex items-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
              >
                <ImageIcon className="w-3.5 h-3.5 text-indigo-600" />
                <span>{img.label}</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Sections & Questions Editor */}
      <div className="space-y-6">
        {draft.sections.map((sec, secIdx) => (
          <section
            key={sec.id}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3 flex-1 min-w-[260px]">
                <span className="text-xs font-mono font-semibold text-indigo-700">
                  SECTION {secIdx + 1}
                </span>
                <input
                  type="text"
                  value={sec.title}
                  onChange={(e) =>
                    updateSection(sec.id, { title: e.target.value })
                  }
                  className="flex-1 px-3 py-1.5 text-sm font-semibold border border-slate-200 rounded-lg"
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
                  className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-white"
                >
                  <option value="listening">Listening Layout</option>
                  <option value="reading">Split Reading Layout</option>
                  <option value="cloze">Split Cloze Layout</option>
                  <option value="focused">Focused Single-Column</option>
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
                      className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">No Audio Track</option>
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
                      title="Start timestamp in seconds"
                      value={sec.audioStartTime ?? 0}
                      onChange={(e) =>
                        updateSection(sec.id, {
                          audioStartTime: Number(e.target.value),
                        })
                      }
                      className="w-20 px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </>
                ) : null}

                <button
                  type="button"
                  onClick={() => removeSection(sec.id)}
                  className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                  aria-label="Delete section"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Instructions
                </label>
                <input
                  type="text"
                  value={sec.instructions}
                  onChange={(e) =>
                    updateSection(sec.id, { instructions: e.target.value })
                  }
                  className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              {(sec.layoutType === 'reading' || sec.layoutType === 'cloze') && (
                <div className="space-y-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <input
                    type="text"
                    value={sec.passageTitle || ''}
                    onChange={(e) =>
                      updateSection(sec.id, { passageTitle: e.target.value })
                    }
                    placeholder="Passage Title"
                    className="w-full px-3 py-1.5 text-sm font-semibold bg-white border border-slate-200 rounded"
                  />
                  <textarea
                    rows={5}
                    value={sec.passageText || ''}
                    onChange={(e) =>
                      updateSection(sec.id, { passageText: e.target.value })
                    }
                    placeholder="Passage text (for Cloze tests, use {{1}}, {{2}} for numbered inline blanks)..."
                    className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-slate-200 rounded"
                  />
                </div>
              )}
            </div>

            {/* Questions inside section */}
            <div className="space-y-4">
              {sec.questions.map((q) => (
                <div
                  key={q.id}
                  className="p-4 bg-slate-50/70 border border-slate-200 rounded-xl space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs font-mono font-bold text-slate-900">
                        Q{q.number}
                      </span>
                      <select
                        value={q.type}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            type: e.target.value as QuestionType,
                          })
                        }
                        className="px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded"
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
                      <label className="text-xs text-slate-600 flex items-center gap-1">
                        Points:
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
                          className="w-16 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => removeQuestion(sec.id, q.id)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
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
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  />

                  {/* Word Limit controls */}
                  {(q.type === 'gap_fill' || q.type === 'form_table') && (
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs text-slate-600 flex items-center gap-1.5">
                        Word Limit:
                        <input
                          type="number"
                          min={1}
                          value={q.wordLimit ?? 2}
                          onChange={(e) =>
                            updateQuestion(sec.id, q.id, {
                              wordLimit: Number(e.target.value),
                            })
                          }
                          className="w-16 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                        />
                      </label>
                      <input
                        type="text"
                        value={q.wordLimitText || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            wordLimitText: e.target.value,
                          })
                        }
                        placeholder="e.g. NO MORE THAN TWO WORDS AND/OR A NUMBER"
                        className="flex-1 min-w-[220px] px-2.5 py-1 text-xs bg-white border border-slate-200 rounded"
                      />
                    </div>
                  )}

                  {/* Map / Diagram Image Selector */}
                  {q.type === 'map_labeling' && (
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs font-semibold text-slate-700">
                        Attached Diagram/Map:
                      </label>
                      <select
                        value={q.imageId || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            imageId: e.target.value || undefined,
                          })
                        }
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded"
                      >
                        <option value="">None selected</option>
                        {draft.images.map((img) => (
                          <option key={img.id} value={img.id}>
                            {img.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Sentence Rewrite helpers */}
                  {q.type === 'sentence_rewrite' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={q.rewriteKeyword || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            rewriteKeyword: e.target.value,
                          })
                        }
                        placeholder="Optional keyword (e.g., DESPITE)"
                        className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded"
                      />
                      <input
                        type="text"
                        value={q.rewriteStarter || ''}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            rewriteStarter: e.target.value,
                          })
                        }
                        placeholder="Optional sentence starter"
                        className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded"
                      />
                    </div>
                  )}

                  {/* Options editor */}
                  {(q.type === 'mcq' ||
                    q.type === 'cloze_mcq' ||
                    q.type === 'tfng' ||
                    q.type === 'ynng' ||
                    q.type === 'matching_headings' ||
                    q.type === 'map_labeling') && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-600">
                        Options (one per line)
                      </div>
                      <textarea
                        rows={3}
                        value={(q.options || []).join('\n')}
                        onChange={(e) =>
                          updateQuestion(sec.id, q.id, {
                            options: e.target.value.split('\n'),
                          })
                        }
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded"
                      />
                    </div>
                  )}

                  {/* Form / Table Completion Matrix Editor */}
                  {q.type === 'form_table' && q.tableRows ? (
                    <div className="space-y-2 bg-white border border-slate-200 rounded-lg p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          Form / Table Rows &amp; Inline Blanks
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const blankId = `blank_${Date.now()}`;
                            const newRow: FormTableRow = {
                              cells: [
                                { text: 'New Row Label' },
                                {
                                  text: `Value: {{${blankId}}}`,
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
                          className="text-xs font-semibold text-indigo-600 hover:underline cursor-pointer"
                        >
                          + Add Row
                        </button>
                      </div>
                      <div className="space-y-2">
                        {q.tableRows.map((row, rIdx) => (
                          <div
                            key={rIdx}
                            className="grid grid-cols-1 md:grid-cols-2 gap-2 p-2 bg-slate-50 rounded border border-slate-200"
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
                                  className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded"
                                />
                                {cell.blankId ? (
                                  <input
                                    type="text"
                                    value={cell.answerKey || ''}
                                    onChange={(e) => {
                                      const nextRows = (
                                        q.tableRows || []
                                      ).map((r, ri) =>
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
                                    placeholder="Blank answer key (e.g. 15 / fifteen)"
                                    className="w-full px-2 py-1 text-xs font-mono bg-emerald-50 border border-emerald-200 rounded"
                                  />
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Answer Key (use / for acceptable variants, e.g., 15 / fifteen)
                        </label>
                        <input
                          type="text"
                          value={q.answerKey || ''}
                          onChange={(e) =>
                            updateQuestion(sec.id, q.id, {
                              answerKey: e.target.value,
                            })
                          }
                          placeholder="e.g., colour / color"
                          className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Explanation (Shown on review)
                        </label>
                        <input
                          type="text"
                          value={q.explanation || ''}
                          onChange={(e) =>
                            updateQuestion(sec.id, q.id, {
                              explanation: e.target.value,
                            })
                          }
                          placeholder="Brief rationale for students..."
                          className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Add Question Bar */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <span className="text-xs font-semibold text-slate-500">
                Add Question:
              </span>
              {(
                [
                  'mcq',
                  'cloze_mcq',
                  'tfng',
                  'ynng',
                  'matching_headings',
                  'gap_fill',
                  'form_table',
                  'map_labeling',
                  'sentence_rewrite',
                ] as QuestionType[]
              ).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => addQuestion(sec.id, t)}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 rounded-md transition-colors cursor-pointer"
                >
                  + {t.replace('_', ' ')}
                </button>
              ))}
            </div>
          </section>
        ))}

        <button
          type="button"
          onClick={addSection}
          className="w-full py-3 border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl text-xs font-semibold text-slate-700 hover:text-indigo-700 flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add New Section
        </button>
      </div>
    </div>
  );
};
