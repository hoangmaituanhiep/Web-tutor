export type UserRole = 'teacher' | 'student';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  verified: boolean;
  isAdmin?: boolean;
  isDemo?: boolean;
  createdAt: string;
}

export interface TeacherAccountRecord {
  uid: string;
  email: string;
  displayName: string;
  verified: boolean;
  createdAt: string;
  updatedAt?: string;
  verifiedAt?: string;
  verifiedBy?: string;
}

export type NotificationType =
  | 'teacher_verification_request'
  | 'teacher_verified'
  | 'teacher_rejected'
  | 'writing_submitted'
  | 'writing_graded'
  | 'info';

export interface AppNotification {
  id: string;
  recipientEmail: string;
  recipientUid?: string;
  type: NotificationType;
  title: string;
  message: string;
  targetUserId?: string;
  targetUserName?: string;
  targetUserEmail?: string;
  testId?: string;
  submissionId?: string;
  status: 'pending' | 'approved' | 'rejected' | 'info';
  read: boolean;
  createdAt: string;
}

export type TestCategory =
  | 'General English'
  | 'IELTS Reading'
  | 'IELTS Listening'
  | 'Writing'
  | 'Mixed';

export type ListeningMode = 'strict' | 'practice';

export type SectionLayoutType =
  | 'listening'
  | 'reading'
  | 'cloze'
  | 'writing'
  | 'focused';

export type QuestionType =
  | 'mcq'
  | 'cloze_mcq'
  | 'tfng'
  | 'ynng'
  | 'matching_headings'
  | 'gap_fill'
  | 'form_table'
  | 'map_labeling'
  | 'sentence_rewrite'
  | 'writing';

export type WritingRubricMode = 'single' | 'ielts' | 'custom';

export interface WritingCriterion {
  id: string;
  label: string;
  maxPoints: number;
}

export interface WritingRubricConfig {
  mode: WritingRubricMode;
  criteria: WritingCriterion[];
}

export interface WritingCriterionScore {
  id: string;
  label: string;
  score: number;
  maxPoints: number;
}

export interface WritingAnnotation {
  id: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  type: 'highlight' | 'comment' | 'edit';
  color: 'blush' | 'sage' | 'peach';
  comment?: string;
  replacementText?: string;
  createdAt: string;
}

export interface FormTableCell {
  text: string;
  isHeader?: boolean;
  blankId?: string;
  blankNumber?: number;
  answerKey?: string;
  wordLimit?: number;
}

export interface FormTableRow {
  cells: FormTableCell[];
}

export interface ExamQuestion {
  id: string;
  number: number;
  type: QuestionType;
  prompt: string;
  wordLimit?: number;
  wordLimitText?: string;
  minWords?: number;
  recommendedWords?: number;
  writingRubric?: WritingRubricConfig;
  options?: string[];
  tableRows?: FormTableRow[];
  imageId?: string;
  answerKey?: string;
  explanation?: string;
  points: number;
  rewriteStarter?: string;
  rewriteKeyword?: string;
  groupId?: string;
  groupTitle?: string;
  groupWordLimitText?: string;
  groupPassageText?: string;
}

export interface ExamSection {
  id: string;
  title: string;
  instructions: string;
  layoutType: SectionLayoutType;
  audioTrackId?: string;
  audioStartTime?: number;
  audioTranscript?: string;
  passageTitle?: string;
  passageText?: string;
  questions: ExamQuestion[];
}

export interface AudioTrack {
  id: string;
  label: string;
  url?: string;
  indexedDbKey?: string;
  sourceType?: 'blob' | 'url' | 'local';
  sizeBytes?: number;
  fileName: string;
  mimeType: string;
  durationSeconds?: number;
}

export interface DiagramImage {
  id: string;
  label: string;
  url?: string;
  indexedDbKey?: string;
  mediaAssetId?: string;
  sourceType?: 'firestore' | 'url' | 'local';
  sizeBytes?: number;
  fileName: string;
  mimeType: string;
}

export interface MediaAssetDoc {
  id: string;
  teacherId: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ScreenMonitorConfig {
  enabled: boolean;
  requireFullscreen: boolean;
  maxViolations: number;
}

export interface ExamTest {
  id: string;
  teacherId: string;
  teacherName: string;
  teacherEmail?: string;
  title: string;
  category: TestCategory;
  timerMinutes: number | null;
  maxScale: number;
  ieltsHalfBandRounding: boolean;
  listeningMode: ListeningMode;
  revealAnswersOnSubmit: boolean;
  hasAnswerKey: boolean;
  screenMonitor: ScreenMonitorConfig;
  parsedLocallyZeroQuota?: boolean;
  rawSourceText?: string;
  audioTracks: AudioTrack[];
  images: DiagramImage[];
  sections: ExamSection[];
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionResult {
  questionId: string;
  parentQuestionId?: string;
  label: string;
  prompt: string;
  questionType: QuestionType;
  studentAnswer: string;
  expectedAnswer: string;
  status: 'correct' | 'incorrect' | 'pending' | 'ai_verified';
  earnedPoints: number;
  maxPoints: number;
  aiFeedback?: string;
  explanation?: string;
  wordCount?: number;
  revisedText?: string;
  annotations?: WritingAnnotation[];
  rubricMode?: WritingRubricMode;
  rubricScores?: WritingCriterionScore[];
  teacherComment?: string;
}

export interface PassageHighlight {
  id: string;
  sectionId: string;
  quote: string;
}

export type ViolationType =
  | 'tab_switch'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'copy_paste'
  | 'context_menu';

export interface ProctoringViolation {
  type: ViolationType;
  timestamp: string;
  awayMs: number;
}

export interface Submission {
  id: string;
  testId: string;
  testTitle: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  answers: Record<string, string>;
  flaggedIds: string[];
  highlights: PassageHighlight[];
  results: QuestionResult[];
  rawScore: number;
  totalPoints: number;
  scaledScore: number;
  maxScale: number;
  ieltsHalfBandRounding: boolean;
  gradingStatus: 'graded' | 'pending_review';
  elapsedSeconds: number;
  violationCount: number;
  violations: ProctoringViolation[];
  submittedAt: string;
  gradedAt?: string;
}
