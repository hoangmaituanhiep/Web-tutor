export const ADMIN_EMAIL = 'hoangmaituanhiep@gmail.com';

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
  status: 'pending' | 'approved' | 'rejected' | 'info';
  read: boolean;
  createdAt: string;
}

export type TestCategory =
  | 'General English'
  | 'IELTS Reading'
  | 'IELTS Listening'
  | 'Mixed';

export type ListeningMode = 'strict' | 'practice';

export type SectionLayoutType = 'listening' | 'reading' | 'cloze' | 'focused';

export type QuestionType =
  | 'mcq'
  | 'cloze_mcq'
  | 'tfng'
  | 'ynng'
  | 'matching_headings'
  | 'gap_fill'
  | 'form_table'
  | 'map_labeling'
  | 'sentence_rewrite';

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
  options?: string[];
  tableRows?: FormTableRow[];
  imageId?: string;
  answerKey?: string;
  explanation?: string;
  points: number;
  rewriteStarter?: string;
  rewriteKeyword?: string;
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
  fileName: string;
  mimeType: string;
  durationSeconds?: number;
}

export interface DiagramImage {
  id: string;
  label: string;
  url?: string;
  indexedDbKey?: string;
  fileName: string;
  mimeType: string;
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
}
