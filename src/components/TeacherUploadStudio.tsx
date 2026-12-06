import React, { useState } from 'react';
import mammoth from 'mammoth';
import {
  FileText,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { fileToBase64, uploadExamMedia } from '../services/mediaStore';
import type {
  AudioTrack,
  DiagramImage,
  ExamSection,
  ExamTest,
  ListeningMode,
  TestCategory,
  UserProfile,
} from '../types/exam';

interface TeacherUploadStudioProps {
  user: UserProfile;
  useDemoMode: boolean;
  onDraftReady: (draft: ExamTest) => void;
  onCancel: () => void;
}

export const TeacherUploadStudio: React.FC<TeacherUploadStudioProps> = ({
  user,
  useDemoMode,
  onDraftReady,
  onCancel,
}) => {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TestCategory>('Mixed');
  const [hasTimer, setHasTimer] = useState(true);
  const [timerMinutes, setTimerMinutes] = useState(30);
  const [maxScale, setMaxScale] = useState<number>(9.0);
  const [ieltsHalfBandRounding, setIeltsHalfBandRounding] = useState(true);
  const [listeningMode, setListeningMode] = useState<ListeningMode>('strict');
  const [revealAnswersOnSubmit, setRevealAnswersOnSubmit] = useState(true);

  const [docFile, setDocFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [images, setImages] = useState<DiagramImage[]>([]);

  const [parsing, setParsing] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDocSelect = (file: File | null) => {
    if (!file) return;
    setError(null);
    setDocFile(file);
    if (!title) {
      const cleanName = file.name.replace(/\.(pdf|docx|txt)$/i, '').replace(/[_-]+/g, ' ');
      setTitle(cleanName);
    }
  };

  const handleAudioUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingMedia(true);
    setError(null);
    try {
      const added: AudioTrack[] = [];
      for (const file of Array.from(files)) {
        const key = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
      setAudioTracks((prev) => [...prev, ...added]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to store audio file.'
      );
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleImageUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingMedia(true);
    setError(null);
    try {
      const added: DiagramImage[] = [];
      for (const file of Array.from(files)) {
        const key = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
      setImages((prev) => [...prev, ...added]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to store image file.'
      );
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleParseWithAi = async () => {
    setError(null);
    if (!docFile && !pastedText.trim()) {
      setError(
        'Please upload an exercise document (.pdf, .docx, .txt) or paste exam text below.'
      );
      return;
    }

    setParsing(true);
    try {
      let textContent = pastedText.trim();
      let pdfBase64: string | undefined;

      if (docFile) {
        const lower = docFile.name.toLowerCase();
        if (lower.endsWith('.docx')) {
          const arrayBuffer = await docFile.arrayBuffer();
          const result = await mammoth.extractRawText({ arrayBuffer });
          textContent = result.value;
          if (!textContent.trim()) {
            throw new Error('Could not extract readable text from .docx file.');
          }
        } else if (lower.endsWith('.txt')) {
          textContent = await docFile.text();
        } else if (lower.endsWith('.pdf')) {
          pdfBase64 = await fileToBase64(docFile);
        } else {
          throw new Error('Unsupported document type. Use .pdf, .docx, or .txt.');
        }
      }

      const resp = await fetch('/api/ai/parse-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textContent: pdfBase64 ? undefined : textContent,
          pdfBase64,
          fileName: docFile?.name || 'pasted-exam.txt',
          category,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'AI document parsing failed.');
      }

      const parsedSections: ExamSection[] = Array.isArray(data.sections)
        ? data.sections
        : [];

      // Auto-link uploaded audio tracks to listening sections in order
      let audioIdx = 0;
      const linkedSections = parsedSections.map((sec) => {
        if (sec.layoutType === 'listening' && audioTracks.length > 0) {
          const track =
            audioTracks[Math.min(audioIdx, audioTracks.length - 1)];
          audioIdx++;
          return { ...sec, audioTrackId: track.id };
        }
        return sec;
      });

      const testId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const now = new Date().toISOString();

      const draft: ExamTest = {
        id: testId,
        teacherId: user.uid,
        teacherName: user.displayName,
        title:
          title.trim() ||
          data.suggestedTitle ||
          'Untitled Parsed Assessment',
        category,
        timerMinutes: hasTimer ? Math.max(1, timerMinutes) : null,
        maxScale: Math.max(1, Number(maxScale) || 10),
        ieltsHalfBandRounding,
        listeningMode,
        revealAnswersOnSubmit,
        hasAnswerKey: Boolean(data.hasAnswerKey),
        audioTracks,
        images,
        sections: linkedSections,
        published: false,
        createdAt: now,
        updatedAt: now,
      };

      onDraftReady(draft);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to parse document.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleStartBlank = () => {
    const testId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const blankDraft: ExamTest = {
      id: testId,
      teacherId: user.uid,
      teacherName: user.displayName,
      title: title.trim() || 'New Custom Assessment',
      category,
      timerMinutes: hasTimer ? Math.max(1, timerMinutes) : null,
      maxScale: Math.max(1, Number(maxScale) || 10),
      ieltsHalfBandRounding,
      listeningMode,
      revealAnswersOnSubmit,
      hasAnswerKey: true,
      audioTracks,
      images,
      sections: [
        {
          id: `sec-${Date.now()}`,
          title:
            category === 'IELTS Listening'
              ? 'Part 1: Listening Task'
              : category === 'IELTS Reading'
                ? 'Reading Passage 1'
                : 'Section 1',
          instructions: 'Answer all questions below.',
          layoutType:
            category === 'IELTS Listening'
              ? 'listening'
              : category === 'IELTS Reading'
                ? 'reading'
                : 'focused',
          audioTrackId: audioTracks[0]?.id,
          questions: [
            {
              id: `q-${Date.now()}`,
              number: 1,
              type: 'mcq',
              prompt: 'Sample question prompt',
              options: ['Option A', 'Option B', 'Option C', 'Option D'],
              answerKey: 'Option A',
              points: 1,
            },
          ],
        },
      ],
      published: false,
      createdAt: now,
      updatedAt: now,
    };
    onDraftReady(blankDraft);
  };

  return (
    <div className="max-w-[1160px] mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Create &amp; Parse New Exam
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Upload your exercise paper, listening tracks, and map diagrams to
            generate an editable interactive test.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-lg cursor-pointer"
        >
          Back to Dashboard
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Multi-File Upload Zone */}
        <div className="lg:col-span-7 space-y-6">
          {/* 1. Document Dropzone */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  1. Exercise Document (.pdf, .docx, .txt)
                </h2>
              </div>
              {docFile ? (
                <button
                  type="button"
                  onClick={() => setDocFile(null)}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  Remove file
                </button>
              ) : null}
            </div>

            <label className="block border-2 border-dashed border-slate-200 hover:border-indigo-400 rounded-xl p-6 text-center cursor-pointer transition-colors bg-slate-50/50">
              <input
                type="file"
                accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                onChange={(e) => handleDocSelect(e.target.files?.[0] || null)}
                className="hidden"
              />
              <Upload className="w-6 h-6 text-indigo-600 mx-auto mb-2" />
              {docFile ? (
                <div className="text-sm font-semibold text-slate-900">
                  {docFile.name}{' '}
                  <span className="font-normal text-slate-500">
                    ({Math.round(docFile.size / 1024)} KB)
                  </span>
                </div>
              ) : (
                <>
                  <div className="text-sm font-medium text-slate-800">
                    Click to choose a PDF, Word (.docx), or Text (.txt) paper
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Gemini extracts passages, tables, word-limit rules, all 5
                    question types, and answer keys.
                  </p>
                </>
              )}
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Or paste raw exercise text / answer key directly
              </label>
              <textarea
                rows={5}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste reading passages, IELTS listening tables, cloze paragraphs, sentence rewrites, and answer keys..."
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
              />
            </div>
          </section>

          {/* 2. Audio Upload Zone */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  2. Listening Audio Tracks (Optional)
                </h2>
              </div>
              <label className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg cursor-pointer transition-colors">
                Add .mp3 / .wav / .m4a
                <input
                  type="file"
                  multiple
                  accept=".mp3,.wav,.m4a,audio/*"
                  onChange={(e) => handleAudioUpload(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>

            <p className="text-xs text-slate-600">
              Upload one full-test track or separate section tracks (e.g., IELTS
              Listening Parts 1–4). You can assign tracks to sections in the
              Preview &amp; Edit Gate.
            </p>

            {audioTracks.length > 0 ? (
              <div className="space-y-2">
                {audioTracks.map((track) => (
                  <div
                    key={track.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {track.label}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {track.fileName}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {track.url ? (
                        <audio
                          controls
                          src={track.url}
                          className="h-8 w-44"
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          setAudioTracks((prev) =>
                            prev.filter((t) => t.id !== track.id)
                          )
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label="Remove audio track"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          {/* 3. Diagram / Map Images */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  3. Diagram / Map Images (Optional)
                </h2>
              </div>
              <label className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg cursor-pointer transition-colors">
                Add Map / Plan Image
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={(e) => handleImageUpload(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>
            <p className="text-xs text-slate-600">
              Attach floor plans, campus maps, or process diagrams to IELTS
              Listening Map/Diagram Labeling questions in the editor.
            </p>
            {images.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {images.map((img) => (
                  <div
                    key={img.id}
                    className="border border-slate-200 rounded-lg p-2 bg-slate-50"
                  >
                    {img.url ? (
                      <img
                        src={img.url}
                        alt={img.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-24 object-contain bg-white rounded border border-slate-100"
                      />
                    ) : null}
                    <div className="flex items-center justify-between gap-1 mt-1.5">
                      <span className="text-xs text-slate-700 truncate">
                        {img.label}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setImages((prev) =>
                            prev.filter((i) => i.id !== img.id)
                          )
                        }
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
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
        </div>

        {/* Right: Test Configuration Form */}
        <div className="lg:col-span-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 sticky top-24">
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-200">
              Exam Configuration &amp; Grading Scale
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Test Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., IELTS Practice Test 4 — Listening & Reading"
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TestCategory)}
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600"
              >
                <option value="General English">General English</option>
                <option value="IELTS Reading">IELTS Reading</option>
                <option value="IELTS Listening">IELTS Listening</option>
                <option value="Mixed">Mixed</option>
              </select>
            </div>

            {/* Countdown Timer */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-xs font-semibold text-slate-700">
                  Countdown Timer
                </span>
                <input
                  type="checkbox"
                  checked={hasTimer}
                  onChange={(e) => setHasTimer(e.target.checked)}
                  className="accent-indigo-600 w-4 h-4 cursor-pointer"
                />
              </label>
              {hasTimer ? (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={timerMinutes}
                    onChange={(e) => setTimerMinutes(Number(e.target.value))}
                    className="w-24 px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                  <span className="text-xs text-slate-600">minutes</span>
                </div>
              ) : null}
            </div>

            {/* Custom Grading Scale */}
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Custom Maximum Score Scale
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.5"
                    min={1}
                    max={1000}
                    value={maxScale}
                    onChange={(e) => setMaxScale(Number(e.target.value))}
                    className="w-28 px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                  <div className="flex items-center gap-1">
                    {[9, 10, 100].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setMaxScale(preset);
                          setIeltsHalfBandRounding(preset === 9);
                        }}
                        className={`px-2 py-1 text-xs font-mono rounded border cursor-pointer ${
                          maxScale === preset
                            ? 'bg-indigo-50 border-indigo-200 text-indigo-700 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        /{preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ieltsHalfBandRounding}
                  onChange={(e) => setIeltsHalfBandRounding(e.target.checked)}
                  className="mt-0.5 accent-indigo-600 w-4 h-4 cursor-pointer"
                />
                <span className="text-xs text-slate-700">
                  <span className="font-semibold block">
                    IELTS Half-Band Rounding
                  </span>
                  Rounds scaled scores to the nearest 0.5 (e.g., 7.5 / 9.0)
                </span>
              </label>
            </div>

            {/* Listening Playback Rules */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Listening Playback Rules
              </label>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => setListeningMode('strict')}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    listeningMode === 'strict'
                      ? 'border-indigo-600 bg-indigo-50/50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900">
                    Strict Exam Mode
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    Audio plays once. Pause, rewind, and scrubbing disabled.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setListeningMode('practice')}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    listeningMode === 'practice'
                      ? 'border-indigo-600 bg-indigo-50/50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900">
                    Practice Mode
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    Full seek bar, replay, and 0.75x / 1x / 1.25x speed.
                  </div>
                </button>
              </div>
            </div>

            {/* Post-Submission Reveal */}
            <div className="pt-2 border-t border-slate-100">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={revealAnswersOnSubmit}
                  onChange={(e) => setRevealAnswersOnSubmit(e.target.checked)}
                  className="mt-0.5 accent-indigo-600 w-4 h-4 cursor-pointer"
                />
                <span className="text-xs text-slate-700">
                  <span className="font-semibold block">
                    Reveal answers &amp; unlock audio on review
                  </span>
                  Students see correct keys, explanations, and replayable audio
                  after submission.
                </span>
              </label>
            </div>

            {error ? (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {error}
              </div>
            ) : null}

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                disabled={parsing || uploadingMedia}
                onClick={handleParseWithAi}
                className="w-full py-3 px-4 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Parsing Document with Gemini...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Parse &amp; Open Preview Gate
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={parsing || uploadingMedia}
                onClick={handleStartBlank}
                className="w-full py-2.5 px-4 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Create Manually Without Document
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
