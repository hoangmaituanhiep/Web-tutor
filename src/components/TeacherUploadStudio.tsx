import React, { useState } from 'react';
import mammoth from 'mammoth';
import {
  Download,
  FileText,
  Headphones,
  Image as ImageIcon,
  Link2,
  Loader2,
  PenTool,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  deleteBlobAudioUrls,
  deleteMediaAssetsByIds,
  fileToBase64,
  formatByteSize,
  isVercelBlobUrl,
  uploadExamMedia,
  validateAndBuildUrlDiagramImage,
} from '../services/mediaStore';
import { ResolvedImage } from './ResolvedImage';
import type {
  AudioTrack,
  DiagramImage,
  ExamSection,
  ExamTest,
  ListeningMode,
  TestCategory,
  UserProfile,
  WritingCriterion,
  WritingRubricMode,
} from '../types/exam';
import { MARKDOWN_TEMPLATE, parseMarkdownTest } from '../utils/markdownParser';
import { createDefaultWritingRubric } from '../utils/writingDiff';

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
  const [taskUrlInputs, setTaskUrlInputs] = useState<Record<string, string>>({});
  const [mapImageUrlInput, setMapImageUrlInput] = useState('');
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [writingTasks, setWritingTasks] = useState<
    Array<{
      id: string;
      title: string;
      prompt: string;
      recommendedWords: number;
      imageId?: string;
    }>
  >([
    {
      id: `wtask-${Date.now()}`,
      title: 'Task 1',
      prompt: '',
      recommendedWords: 250,
    },
  ]);
  const [writingRubricMode, setWritingRubricMode] =
    useState<WritingRubricMode>('single');
  const [customCriteria, setCustomCriteria] = useState<WritingCriterion[]>([
    { id: 'crit-content', label: 'Content & Ideas', maxPoints: 9 },
    { id: 'crit-language', label: 'Language & Style', maxPoints: 9 },
  ]);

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
    setMediaNotice(null);
    try {
      const added: AudioTrack[] = [];
      let warningMsg: string | undefined;
      for (const file of Array.from(files)) {
        const key = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
    setMediaNotice(null);
    try {
      const added: DiagramImage[] = [];
      let warningMsg: string | undefined;
      for (const file of Array.from(files)) {
        const key = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
      setImages((prev) => [...prev, ...added]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleMapImageUrlAttach = async () => {
    const rawUrl = mapImageUrlInput.trim();
    if (!rawUrl) return;
    setUploadingMedia(true);
    setError(null);
    setMediaNotice(null);
    try {
      const urlImage = await validateAndBuildUrlDiagramImage(rawUrl);
      setImages((prev) => [...prev, urlImage]);
      setMapImageUrlInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid image URL.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleRemoveImage = (imgId: string) => {
    const target = images.find((i) => i.id === imgId);
    setImages((prev) => prev.filter((i) => i.id !== imgId));
    setWritingTasks((prev) =>
      prev.map((t) => (t.imageId === imgId ? { ...t, imageId: undefined } : t))
    );
    const cleanupIds = [target?.mediaAssetId, target?.indexedDbKey].filter(
      (id): id is string => Boolean(id)
    );
    if (cleanupIds.length > 0) {
      void deleteMediaAssetsByIds(cleanupIds, useDemoMode);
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
      teacherEmail: user.email,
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

  const handleTaskImageUpload = async (
    taskId: string,
    file: File | null
  ) => {
    if (!file) return;
    setUploadingMedia(true);
    setError(null);
    setMediaNotice(null);
    try {
      const key = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const stored = await uploadExamMedia(file, 'images', key, useDemoMode);
      if (stored.warning) setMediaNotice(stored.warning);
      const newImage: DiagramImage = {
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
      };
      const prevTask = writingTasks.find((t) => t.id === taskId);
      const prevImageId = prevTask?.imageId;
      const oldImg = prevImageId
        ? images.find((i) => i.id === prevImageId)
        : undefined;
      const stillUsedElsewhere = prevImageId
        ? writingTasks.some(
            (t) => t.id !== taskId && t.imageId === prevImageId
          )
        : false;

      setImages((prev) => [
        ...prev.filter((i) => stillUsedElsewhere || i.id !== prevImageId),
        newImage,
      ]);
      setWritingTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, imageId: key } : t))
      );

      if (oldImg && !stillUsedElsewhere) {
        const oldIds = [oldImg.mediaAssetId, oldImg.indexedDbKey].filter(
          (id): id is string => Boolean(id)
        );
        if (oldIds.length > 0) {
          void deleteMediaAssetsByIds(oldIds, useDemoMode);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleTaskImageUrlAttach = async (taskId: string) => {
    const rawUrl = (taskUrlInputs[taskId] || '').trim();
    if (!rawUrl) return;
    setUploadingMedia(true);
    setError(null);
    setMediaNotice(null);
    try {
      const urlImage = await validateAndBuildUrlDiagramImage(rawUrl);
      const prevTask = writingTasks.find((t) => t.id === taskId);
      const prevImageId = prevTask?.imageId;
      const oldImg = prevImageId
        ? images.find((i) => i.id === prevImageId)
        : undefined;
      const stillUsedElsewhere = prevImageId
        ? writingTasks.some(
            (t) => t.id !== taskId && t.imageId === prevImageId
          )
        : false;

      setImages((prev) => [
        ...prev.filter((i) => stillUsedElsewhere || i.id !== prevImageId),
        urlImage,
      ]);
      setWritingTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, imageId: urlImage.id } : t))
      );
      setTaskUrlInputs((prev) => ({ ...prev, [taskId]: '' }));

      if (oldImg && !stillUsedElsewhere) {
        const oldIds = [oldImg.mediaAssetId, oldImg.indexedDbKey].filter(
          (id): id is string => Boolean(id)
        );
        if (oldIds.length > 0) {
          void deleteMediaAssetsByIds(oldIds, useDemoMode);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid image URL.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleCreateWritingDraft = () => {
    setError(null);
    const validTasks = writingTasks.filter((t) => t.prompt.trim().length > 0);
    if (validTasks.length === 0) {
      setError('Enter at least one Writing topic.');
      return;
    }

    const scale = Math.max(1, Number(maxScale) || 9);
    const rubric =
      writingRubricMode === 'custom'
        ? {
            mode: 'custom' as const,
            criteria: customCriteria
              .filter((c) => c.label.trim())
              .map((c) => ({
                ...c,
                maxPoints: Math.max(1, Number(c.maxPoints) || scale),
              })),
          }
        : createDefaultWritingRubric(writingRubricMode, scale);

    const sections: ExamSection[] = validTasks.map((task, idx) => ({
      id: `sec-w-${Date.now()}-${idx + 1}`,
      title: task.title.trim() || `Task ${idx + 1}`,
      instructions:
        task.recommendedWords > 0
          ? `Write at least ${task.recommendedWords} words.`
          : 'Write your response.',
      layoutType: 'writing',
      questions: [
        {
          id: `q-w-${Date.now()}-${idx + 1}`,
          number: idx + 1,
          type: 'writing',
          prompt: task.prompt.trim(),
          recommendedWords:
            task.recommendedWords > 0 ? task.recommendedWords : undefined,
          imageId: task.imageId,
          writingRubric: rubric,
          points: scale,
        },
      ],
    }));

    const draft = buildDraftFromSections(
      sections,
      'Writing Exam',
      false,
      true
    );
    onDraftReady(draft);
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
    const scale = Math.max(1, Number(maxScale) || 9);
    const isWriting = category === 'Writing';
    const draft = buildDraftFromSections(
      [
        {
          id: `sec-${Date.now()}`,
          title: isWriting
            ? 'Task 1'
            : category === 'IELTS Listening'
              ? 'Part 1'
              : category === 'IELTS Reading'
                ? 'Passage 1'
                : 'Section 1',
          instructions: isWriting
            ? 'Write your response.'
            : 'Answer all questions.',
          layoutType: isWriting
            ? 'writing'
            : category === 'IELTS Listening'
              ? 'listening'
              : category === 'IELTS Reading'
                ? 'reading'
                : 'focused',
          audioTrackId: audioTracks[0]?.id,
          questions: [
            isWriting
              ? {
                  id: `q-${Date.now()}`,
                  number: 1,
                  type: 'writing',
                  prompt: 'Write an essay on the topic below.',
                  recommendedWords: 250,
                  writingRubric: createDefaultWritingRubric('single', scale),
                  points: scale,
                }
              : {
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
      isWriting ? 'New Writing Exam' : 'New Exam',
      !isWriting,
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
        {/* Left: Upload Zone / Writing Composer */}
        <div className="lg:col-span-7 space-y-6">
          {category === 'Writing' ? (
            <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PenTool className="w-4 h-4 text-[#4A5759]" />
                  <h2 className="text-sm font-bold text-[#4A5759]">
                    Writing Tasks
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setWritingTasks((prev) => [
                      ...prev,
                      {
                        id: `wtask-${Date.now()}-${prev.length + 1}`,
                        title: `Task ${prev.length + 1}`,
                        prompt: '',
                        recommendedWords: 250,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Task
                </button>
              </div>

              <div className="space-y-4">
                {writingTasks.map((task, idx) => {
                  const linkedImg = images.find((i) => i.id === task.imageId);
                  return (
                    <div
                      key={task.id}
                      className="p-4 bg-[#F7E1D7]/55 border border-[#DEDBD2] rounded-xl space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={task.title}
                          onChange={(e) =>
                            setWritingTasks((prev) =>
                              prev.map((t) =>
                                t.id === task.id
                                  ? { ...t, title: e.target.value }
                                  : t
                              )
                            )
                          }
                          placeholder={`Task ${idx + 1}`}
                          className="w-40 px-2.5 py-1 text-xs font-bold text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                        />

                        <div className="flex items-center gap-2">
                          <label className="text-[11px] font-semibold text-[#4A5759]/80">
                            Target words
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={task.recommendedWords}
                            onChange={(e) =>
                              setWritingTasks((prev) =>
                                prev.map((t) =>
                                  t.id === task.id
                                    ? {
                                        ...t,
                                        recommendedWords: Math.max(
                                          0,
                                          Number(e.target.value) || 0
                                        ),
                                      }
                                    : t
                                )
                              )
                            }
                            className="w-20 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                          />
                          {writingTasks.length > 1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setWritingTasks((prev) =>
                                  prev.filter((t) => t.id !== task.id)
                                )
                              }
                              className="p-1 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                              aria-label="Remove task"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <textarea
                        rows={4}
                        value={task.prompt}
                        onChange={(e) =>
                          setWritingTasks((prev) =>
                            prev.map((t) =>
                              t.id === task.id
                                ? { ...t, prompt: e.target.value }
                                : t
                            )
                          )
                        }
                        placeholder="Enter writing topic / prompt..."
                        className="w-full px-3 py-2 text-sm text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/50 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                      />

                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-white border border-[#DEDBD2] hover:bg-[#B0C4B1]/40 rounded-lg cursor-pointer shrink-0">
                            <ImageIcon className="w-3.5 h-3.5" />
                            {linkedImg ? 'Replace File' : '+ Upload Image'}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                void handleTaskImageUpload(
                                  task.id,
                                  e.target.files?.[0] || null
                                );
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>

                          <div className="flex items-center gap-1.5 flex-1 min-w-[210px]">
                            <input
                              type="url"
                              value={taskUrlInputs[task.id] || ''}
                              onChange={(e) =>
                                setTaskUrlInputs((prev) => ({
                                  ...prev,
                                  [task.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleTaskImageUrlAttach(task.id);
                                }
                              }}
                              placeholder="Or paste https:// image URL..."
                              className="flex-1 px-2.5 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
                            />
                            <button
                              type="button"
                              disabled={
                                uploadingMedia ||
                                !(taskUrlInputs[task.id] || '').trim()
                              }
                              onClick={() =>
                                void handleTaskImageUrlAttach(task.id)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 disabled:opacity-50 rounded-lg cursor-pointer shrink-0 whitespace-nowrap"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              Attach URL
                            </button>
                          </div>
                        </div>

                        {linkedImg ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-white border border-[#DEDBD2] rounded-lg">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ResolvedImage
                                image={linkedImg}
                                alt={linkedImg.label}
                                className="h-12 w-20 object-contain bg-[#F7E1D7]/30 border border-[#DEDBD2] rounded shrink-0"
                                fallbackClassName="h-12 w-20 rounded bg-[#EDAFB8]/20 border border-[#EDAFB8] flex items-center justify-center text-[10px] text-[#4A5759] shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#4A5759] truncate">
                                  {linkedImg.label}
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-[#4A5759]/70">
                                  {linkedImg.sourceType === 'url'
                                    ? 'URL'
                                    : `${(linkedImg.mimeType || 'image').replace('image/', '').toUpperCase()}${
                                        linkedImg.sizeBytes
                                          ? ` · ${formatByteSize(linkedImg.sizeBytes)}`
                                          : ''
                                      }`}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(linkedImg.id)}
                              className="px-2 py-1 text-[11px] font-semibold bg-[#EDAFB8]/60 hover:bg-[#EDAFB8] text-[#4A5759] rounded cursor-pointer shrink-0"
                            >
                              Remove
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Rubric selector */}
              <div className="pt-2 border-t border-[#DEDBD2] space-y-2.5">
                <div className="text-xs font-bold text-[#4A5759]">
                  Scoring Rubric
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['single', 'Single Score'],
                      ['ielts', 'IELTS 4 Criteria'],
                      ['custom', 'Custom Criteria'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setWritingRubricMode(mode)}
                      className={`py-2 px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        writingRubricMode === mode
                          ? 'border-[#4A5759] bg-[#4A5759] text-white'
                          : 'border-[#DEDBD2] text-[#4A5759] hover:bg-[#F7E1D7]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {writingRubricMode === 'custom' ? (
                  <div className="p-3 bg-[#DEDBD2]/30 rounded-lg space-y-2">
                    {customCriteria.map((crit, cIdx) => (
                      <div key={crit.id} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={crit.label}
                          onChange={(e) =>
                            setCustomCriteria((prev) =>
                              prev.map((c, ci) =>
                                ci === cIdx
                                  ? { ...c, label: e.target.value }
                                  : c
                              )
                            )
                          }
                          placeholder="Criterion name"
                          className="flex-1 px-2.5 py-1 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded focus:outline-none focus:ring-2 focus:ring-[#B0C4B1]"
                        />
                        <input
                          type="number"
                          min={1}
                          step={0.5}
                          value={crit.maxPoints}
                          onChange={(e) =>
                            setCustomCriteria((prev) =>
                              prev.map((c, ci) =>
                                ci === cIdx
                                  ? {
                                      ...c,
                                      maxPoints: Math.max(
                                        1,
                                        Number(e.target.value) || 1
                                      ),
                                    }
                                  : c
                              )
                            )
                          }
                          className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-[#4A5759] bg-white border border-[#DEDBD2] rounded"
                        />
                        {customCriteria.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setCustomCriteria((prev) =>
                                prev.filter((_, ci) => ci !== cIdx)
                              )
                            }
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
                      onClick={() =>
                        setCustomCriteria((prev) => [
                          ...prev,
                          {
                            id: `crit-${Date.now()}-${prev.length + 1}`,
                            label: `Criterion ${prev.length + 1}`,
                            maxPoints: Math.max(1, Number(maxScale) || 9),
                          },
                        ])
                      }
                      className="text-xs font-semibold text-[#4A5759] hover:underline cursor-pointer"
                    >
                      + Criterion
                    </button>
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                disabled={uploadingMedia}
                onClick={handleCreateWritingDraft}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#4A5759] hover:bg-[#4A5759]/90 disabled:opacity-60 rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <PenTool className="w-4 h-4" />
                Create Writing Exam
              </button>
            </section>
          ) : null}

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
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer transition-colors">
                {uploadingMedia ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : null}
                + Audio
                <input
                  type="file"
                  multiple
                  disabled={uploadingMedia}
                  accept=".mp3,.wav,.m4a,audio/*"
                  onChange={(e) => {
                    void handleAudioUpload(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            {mediaNotice && mediaNotice.toLowerCase().includes('audio') ? (
              <div className="p-2.5 bg-[#F7E1D7] border border-[#EDAFB8] rounded-lg text-[11px] font-medium text-[#4A5759]">
                {mediaNotice}
              </div>
            ) : null}

            {audioTracks.length > 0 ? (
              <div className="space-y-2">
                {audioTracks.map((track) => {
                  const isCloudAudio =
                    track.sourceType === 'blob' || isVercelBlobUrl(track.url);
                  return (
                    <div
                      key={track.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 bg-[#F7E1D7]/70 border border-[#DEDBD2] rounded-lg"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-semibold text-[#4A5759] truncate">
                          {track.label}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold text-[#4A5759] rounded shrink-0 ${
                            isCloudAudio ? 'bg-[#B0C4B1]' : 'bg-[#EDAFB8]'
                          }`}
                        >
                          {isCloudAudio ? 'Cloud' : 'Local'}
                        </span>
                        {track.sizeBytes ? (
                          <span className="text-[10px] font-mono tabular-nums text-[#4A5759]/70 shrink-0">
                            {formatByteSize(track.sizeBytes)}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {track.url ? (
                          <audio controls src={track.url} className="h-8 w-40" />
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            if (!useDemoMode && isVercelBlobUrl(track.url)) {
                              void deleteBlobAudioUrls([track.url as string]);
                            }
                            setAudioTracks((prev) =>
                              prev.filter((t) => t.id !== track.id)
                            );
                          }}
                          className="p-1 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer"
                          aria-label="Remove audio"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>

          {/* 3. Map / Diagram Images */}
          <section className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-[#4A5759]" />
                <h2 className="text-sm font-bold text-[#4A5759]">
                  Map &amp; Prompt Images
                </h2>
              </div>
              <label className="px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#B0C4B1] hover:bg-[#B0C4B1]/85 rounded-lg cursor-pointer transition-colors shrink-0">
                + Image
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={(e) => {
                    void handleImageUpload(e.target.files);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="url"
                value={mapImageUrlInput}
                onChange={(e) => setMapImageUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleMapImageUrlAttach();
                  }
                }}
                placeholder="Or paste https:// image URL..."
                className="flex-1 px-3 py-1.5 text-xs text-[#4A5759] bg-white border border-[#DEDBD2] rounded-lg placeholder:text-[#4A5759]/45 focus:outline-none focus:ring-2 focus:ring-[#B0C4B1] focus:border-[#4A5759]"
              />
              <button
                type="button"
                disabled={uploadingMedia || !mapImageUrlInput.trim()}
                onClick={() => void handleMapImageUrlAttach()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#4A5759] bg-[#F7E1D7] hover:bg-[#B0C4B1]/60 border border-[#DEDBD2] disabled:opacity-50 rounded-lg cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5" />
                Attach URL
              </button>
            </div>

            {mediaNotice && !mediaNotice.toLowerCase().includes('audio') ? (
              <div className="p-2.5 bg-[#F7E1D7] border border-[#EDAFB8] rounded-lg text-[11px] font-medium text-[#4A5759]">
                {mediaNotice}
              </div>
            ) : null}

            {images.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {images.map((img) => (
                  <div
                    key={img.id}
                    className="border border-[#DEDBD2] rounded-lg p-2 bg-[#F7E1D7]/60 space-y-1.5"
                  >
                    <ResolvedImage
                      image={img}
                      alt={img.label}
                      className="w-full h-20 object-contain bg-white rounded"
                      fallbackClassName="w-full h-20 rounded bg-[#EDAFB8]/20 border border-[#EDAFB8] flex items-center justify-center text-[10px] text-[#4A5759]"
                    />
                    <div className="flex items-center justify-between gap-1">
                      <div className="min-w-0">
                        <div className="text-xs text-[#4A5759] truncate">
                          {img.label}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-[#4A5759]/70">
                          {img.sourceType === 'url'
                            ? 'URL'
                            : formatByteSize(img.sizeBytes) || 'Saved'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(img.id)}
                        className="p-0.5 text-[#4A5759] hover:bg-[#EDAFB8] rounded cursor-pointer shrink-0"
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
          <div className="bg-white border border-[#DEDBD2] rounded-xl p-5 space-y-4 sticky top-6">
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
                <option value="Writing">Writing</option>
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
