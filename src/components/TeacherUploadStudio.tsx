import React, { useState } from 'react';
import mammoth from 'mammoth';
import {
  Download,
  FileText,
  Headphones,
  Image as ImageIcon,
  Loader2,
  Shield,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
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
import { MARKDOWN_TEMPLATE, parseMarkdownTest } from '../utils/markdownParser';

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

  const [monitorEnabled, setMonitorEnabled] = useState(false);
  const [requireFullscreen, setRequireFullscreen] = useState(false);
  const [maxViolations, setMaxViolations] = useState(3);

  const [docFile, setDocFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [isMarkdownFile, setIsMarkdownFile] = useState(false);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [images, setImages] = useState<DiagramImage[]>([]);

  const [parsing, setParsing] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDownloadTemplate = () => {
    const blob = new Blob([MARKDOWN_TEMPLATE], {
      type: 'text/markdown;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'web-tutor-template.md');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDocSelect = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setDocFile(file);
    const isMd = file.name.toLowerCase().endsWith('.md');
    setIsMarkdownFile(isMd);

    if (!title) {
      const cleanName = file.name
        .replace(/\.(md|pdf|docx|txt)$/i, '')
        .replace(/[_-]+/g, ' ');
      setTitle(cleanName);
    }

    if (isMd) {
      try {
        const mdText = await file.text();
        setPastedText(mdText);
      } catch {
        // Ignore read preview error
      }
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
      setError(err instanceof Error ? err.message : 'Audio upload failed.');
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
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const buildDraftFromSections = (
    sections: ExamSection[],
    suggestedTitle: string,
    hasAnswerKey: boolean,
    parsedLocallyZeroQuota: boolean,
    rawSourceText?: string
  ): ExamTest => {
    let audioIdx = 0;
    const linkedSections = sections.map((sec) => {
      if (sec.layoutType === 'listening' && audioTracks.length > 0) {
        const track = audioTracks[Math.min(audioIdx, audioTracks.length - 1)];
        audioIdx++;
        return { ...sec, audioTrackId: track.id };
      }
      return sec;
    });

    const testId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();

    return {
      id: testId,
      teacherId: user.uid,
      teacherName: user.displayName,
      title: title.trim() || suggestedTitle || 'Untitled Exam',
      category,
      timerMinutes: hasTimer ? Math.max(1, timerMinutes) : null,
      maxScale: Math.max(1, Number(maxScale) || 10),
      ieltsHalfBandRounding,
      listeningMode,
      revealAnswersOnSubmit,
      hasAnswerKey,
      screenMonitor: {
        enabled: monitorEnabled,
        requireFullscreen,
        maxViolations: Math.max(0, Number(maxViolations) || 0),
      },
      parsedLocallyZeroQuota,
      rawSourceText,
      audioTracks,
      images,
      sections: linkedSections,
      published: false,
      createdAt: now,
      updatedAt: now,
    };
  };

  const handleParseExam = async () => {
    setError(null);
    if (!docFile && !pastedText.trim()) {
      setError('Upload a file or paste text.');
      return;
    }

    if (isMarkdownFile || docFile?.name.toLowerCase().endsWith('.md')) {
      const mdSource = docFile ? await docFile.text() : pastedText;
      const parsed = parseMarkdownTest(mdSource);
      const draft = buildDraftFromSections(
        parsed.sections,
        parsed.suggestedTitle,
        parsed.hasAnswerKey,
        true,
        mdSource
      );
      onDraftReady(draft);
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
            throw new Error('Empty .docx file.');
          }
        } else if (lower.endsWith('.txt')) {
          textContent = await docFile.text();
        } else if (lower.endsWith('.pdf')) {
          pdfBase64 = await fileToBase64(docFile);
        } else {
          throw new Error('Use .md, .pdf, .docx, or .txt.');
        }
      }

      const resp = await apiFetch('/api/ai/parse-exam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          textContent: pdfBase64 ? undefined : textContent,
          pdfBase64,
          fileName: docFile?.name || 'exam.txt',
          category,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Parse failed.');
      }

      const parsedSections: ExamSection[] = Array.isArray(data.sections)
        ? data.sections
        : [];

      const draft = buildDraftFromSections(
        parsedSections,
        data.suggestedTitle || 'Parsed Exam',
        Boolean(data.hasAnswerKey),
        false,
        pdfBase64 ? undefined : textContent
      );

      onDraftReady(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Parse failed.');
    } finally {
      setParsing(false);
    }
  };

  const handleStartBlank = () => {
    const draft = buildDraftFromSections(
      [
        {
          id: `sec-${Date.now()}`,
          title:
            category === 'IELTS Listening'
              ? 'Part 1'
              : category === 'IELTS Reading'
                ? 'Passage 1'
                : 'Section 1',
          instructions: 'Answer all questions.',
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
              prompt: 'Question 1',
              options: ['Option A', 'Option B', 'Option C', 'Option D'],
              answerKey: 'Option A',
              points: 1,
            },
          ],
        },
      ],
      'New Exam',
      true,
      true
    );
    onDraftReady(draft);
  };

  return (
    <div className="max-w-[1160px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#4A5759]/20 pb-4">
        <h1 className="text-2xl font-bold text-[#4A5759]">New Exam</h1>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer"
        >
          Back
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Upload Zone */}
        <div className="lg:col-span-7 space-y-6">
          {/* 1. Document */}
          <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#4A5759]" />
                <h2 className="text-sm font-bold text-[#4A5759]">
                  Exercise File
                </h2>
                {isMarkdownFile ? (
                  <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-[#B0C4B1] text-[#4A5759] rounded">
                    0 AI Quota
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-md cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download .md Template
                </button>
                {docFile ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDocFile(null);
                      setIsMarkdownFile(false);
                    }}
                    className="px-2 py-0.5 text-xs font-semibold bg-[#EDAFB8]/60 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                  >
                    Clear
                  </button>
                ) : null}
              </div>
            </div>

            <label className="block border-2 border-dashed border-[#4A5759]/35 hover:border-[#4A5759] rounded-xl p-6 text-center cursor-pointer transition-colors bg-[#F7E1D7]/55 hover:bg-[#F7E1D7]">
              <input
                type="file"
                accept=".md,.pdf,.docx,.txt,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                onChange={(e) => handleDocSelect(e.target.files?.[0] || null)}
                className="hidden"
              />
              <Upload className="w-5 h-5 text-[#4A5759] mx-auto mb-2" />
              {docFile ? (
                <div className="text-sm font-semibold text-[#4A5759]">
                  {docFile.name}{' '}
                  <span className="font-mono text-xs font-normal text-[#4A5759]/75">
                    ({Math.max(1, Math.round(docFile.size / 1024))} KB)
                  </span>
                </div>
              ) : (
                <div className="text-xs font-semibold text-[#4A5759]">
                  .md · .pdf · .docx · .txt
                </div>
              )}
            </label>

            <textarea
              rows={5}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder="Paste text or Markdown..."
              className="w-full px-3.5 py-2.5 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
            />
          </section>

          {/* 2. Audio */}
          <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-[#4A5759]" />
                <h2 className="text-sm font-bold text-[#4A5759]">
                  Audio Tracks
                </h2>
              </div>
              <label className="px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer transition-colors">
                + Audio
                <input
                  type="file"
                  multiple
                  accept=".mp3,.wav,.m4a,audio/*"
                  onChange={(e) => handleAudioUpload(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>

            {audioTracks.length > 0 ? (
              <div className="space-y-2">
                {audioTracks.map((track) => (
                  <div
                    key={track.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-lg"
                  >
                    <span className="text-xs font-semibold text-[#4A5759] truncate">
                      {track.label}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      {track.url ? (
                        <audio controls src={track.url} className="h-8 w-40" />
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          setAudioTracks((prev) =>
                            prev.filter((t) => t.id !== track.id)
                          )
                        }
                        className="p-1 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                        aria-label="Remove audio"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          {/* 3. Map / Diagram Images */}
          <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-[#4A5759]" />
                <h2 className="text-sm font-bold text-[#4A5759]">
                  Map Images
                </h2>
              </div>
              <label className="px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer transition-colors">
                + Image
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={(e) => handleImageUpload(e.target.files)}
                  className="hidden"
                />
              </label>
            </div>
            {images.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {images.map((img) => (
                  <div
                    key={img.id}
                    className="border border-[#DEDBD2] rounded-lg p-2 bg-[#F7E1D7]/60"
                  >
                    {img.url ? (
                      <img
                        src={img.url}
                        alt={img.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-20 object-contain bg-white rounded"
                      />
                    ) : null}
                    <div className="flex items-center justify-between gap-1 mt-1">
                      <span className="text-xs text-[#4A5759] truncate">
                        {img.label}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setImages((prev) =>
                            prev.filter((i) => i.id !== img.id)
                          )
                        }
                        className="p-0.5 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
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

        {/* Right: Settings */}
        <div className="lg:col-span-5">
          <div className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4 sticky top-24">
            <h2 className="text-sm font-bold text-[#4A5759] pb-3 border-b border-[#DEDBD2]">
              Settings
            </h2>

            <div>
              <label className="block text-xs font-semibold text-[#4A5759] mb-1">
                Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Exam title"
                className="w-full px-3 py-2 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5759] mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TestCategory)}
                className="w-full px-3 py-2 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
              >
                <option value="General English">General English</option>
                <option value="IELTS Reading">IELTS Reading</option>
                <option value="IELTS Listening">IELTS Listening</option>
                <option value="Mixed">Mixed</option>
              </select>
            </div>

            {/* Timer */}
            <div className="pt-2 border-t border-[#DEDBD2] flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A5759] cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasTimer}
                  onChange={(e) => setHasTimer(e.target.checked)}
                  className="accent-[#4A5759] w-4 h-4 cursor-pointer"
                />
                Timer (min)
              </label>
              {hasTimer ? (
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={timerMinutes}
                  onChange={(e) => setTimerMinutes(Number(e.target.value))}
                  className="w-20 px-2.5 py-1 text-sm font-mono tabular-nums text-[#4A5759] border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                />
              ) : null}
            </div>

            {/* Grading Scale */}
            <div className="pt-2 border-t border-[#DEDBD2] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#4A5759]">
                  Max Score
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.5"
                    min={1}
                    max={1000}
                    value={maxScale}
                    onChange={(e) => setMaxScale(Number(e.target.value))}
                    className="w-20 px-2.5 py-1 text-sm font-mono tabular-nums text-[#4A5759] border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                  />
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
                          ? 'bg-[#4A5759] border-[#4A5759] text-white font-semibold'
                          : 'bg-white border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]'
                      }`}
                    >
                      /{preset}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A5759] cursor-pointer">
                <input
                  type="checkbox"
                  checked={ieltsHalfBandRounding}
                  onChange={(e) => setIeltsHalfBandRounding(e.target.checked)}
                  className="accent-[#4A5759] w-4 h-4 cursor-pointer"
                />
                IELTS 0.5 Rounding
              </label>
            </div>

            {/* Audio Mode */}
            <div className="pt-2 border-t border-[#DEDBD2] space-y-2">
              <div className="text-xs font-semibold text-[#4A5759]">
                Audio Mode
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setListeningMode('strict')}
                  className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    listeningMode === 'strict'
                      ? 'border-[#4A5759] bg-[#4A5759] text-white'
                      : 'border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]'
                  }`}
                >
                  Strict Exam
                </button>
                <button
                  type="button"
                  onClick={() => setListeningMode('practice')}
                  className={`py-2 px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    listeningMode === 'practice'
                      ? 'border-[#4A5759] bg-[#4A5759] text-white'
                      : 'border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]'
                  }`}
                >
                  Practice
                </button>
              </div>
            </div>

            {/* Screen Monitor */}
            <div className="pt-2 border-t border-[#DEDBD2] space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4A5759]">
                  <Shield className="w-3.5 h-3.5" />
                  Screen Monitor
                </span>
                <input
                  type="checkbox"
                  checked={monitorEnabled}
                  onChange={(e) => setMonitorEnabled(e.target.checked)}
                  className="accent-[#4A5759] w-4 h-4 cursor-pointer"
                />
              </label>

              {monitorEnabled ? (
                <div className="p-3 bg-[#F7E1D7] border border-[#DEDBD2] rounded-lg space-y-2.5">
                  <label className="flex items-center justify-between text-xs font-medium text-[#4A5759] cursor-pointer">
                    <span>Require Fullscreen</span>
                    <input
                      type="checkbox"
                      checked={requireFullscreen}
                      onChange={(e) => setRequireFullscreen(e.target.checked)}
                      className="accent-[#4A5759] w-4 h-4 cursor-pointer"
                    />
                  </label>
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#4A5759]">
                    <span>Auto-submit violations (0 = log only)</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={maxViolations}
                      onChange={(e) => setMaxViolations(Number(e.target.value))}
                      className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                    />
                  </div>
                </div>
              ) : null}
            </div>

            <div className="pt-2 border-t border-[#DEDBD2]">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A5759] cursor-pointer">
                <input
                  type="checkbox"
                  checked={revealAnswersOnSubmit}
                  onChange={(e) => setRevealAnswersOnSubmit(e.target.checked)}
                  className="accent-[#4A5759] w-4 h-4 cursor-pointer"
                />
                Reveal Answers After Submit
              </label>
            </div>

            {error ? (
              <div className="p-2.5 bg-[#EDAFB8]/35 border border-[#EDAFB8] rounded-lg text-xs font-medium text-[#4A5759]">
                {error}
              </div>
            ) : null}

            <div className="space-y-2 pt-2">
              <button
                type="button"
                disabled={parsing || uploadingMedia}
                onClick={handleParseExam}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Parsing...
                  </>
                ) : isMarkdownFile ? (
                  <>
                    <FileText className="w-4 h-4" />
                    Load .md (0 AI Quota)
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    Parse &amp; Preview
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={parsing || uploadingMedia}
                onClick={handleStartBlank}
                className="w-full py-2 px-4 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/60 border border-[#DEDBD2] rounded-lg transition-colors cursor-pointer"
              >
                Blank Exam
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
