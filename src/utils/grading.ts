import type {
  ExamQuestion,
  ExamTest,
  QuestionResult,
  Submission,
} from '../types/exam';

export function normalizeText(val: string): string {
  return val
    .replace(/\*\*/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.,!?;:]+$/g, '')
    .toLowerCase();
}

export function countWords(val: string): number {
  const trimmed = val.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function extractLeadingRoman(val: string): string | null {
  const match = /^([ivx]+)\s*[—\-.:)]/i.exec(val.trim());
  if (match) return match[1].toLowerCase();
  const bare = /^([ivx]+)$/i.exec(val.trim());
  return bare ? bare[1].toLowerCase() : null;
}

export function matchesAnswerKey(
  studentAnswer: string,
  answerKey: string
): boolean {
  const normalizedStudent = normalizeText(studentAnswer);
  if (!normalizedStudent) return false;
  const variants = answerKey
    .split('/')
    .map((v) => normalizeText(v))
    .filter(Boolean);
  if (variants.includes(normalizedStudent)) {
    return true;
  }

  const studentRoman = extractLeadingRoman(normalizedStudent);
  if (studentRoman) {
    return variants.some((variant) => {
      if (variant === studentRoman) return true;
      const variantRoman = extractLeadingRoman(variant);
      return variantRoman !== null && variantRoman === studentRoman;
    });
  }

  return false;
}

export function computeScaledScore(
  earnedPoints: number,
  totalPoints: number,
  maxScale: number,
  ieltsHalfBandRounding: boolean
): number {
  if (totalPoints <= 0) return 0;
  const rawScaled = (earnedPoints / totalPoints) * maxScale;
  if (ieltsHalfBandRounding) {
    return Math.round(rawScaled * 2) / 2;
  }
  return Math.round(rawScaled * 100) / 100;
}

export function formatScoreValue(
  score: number,
  ieltsHalfBandRounding: boolean
): string {
  if (ieltsHalfBandRounding) {
    return score.toFixed(1);
  }
  return Number.isInteger(score) ? String(score) : score.toFixed(2).replace(/\.?0+$/, '');
}

export function getQuestionAnswerSlots(
  q: ExamQuestion
): Array<{
  slotId: string;
  label: string;
  prompt: string;
  answerKey: string;
  points: number;
}> {
  if (q.type === 'form_table' && q.tableRows && q.tableRows.length > 0) {
    const slots: Array<{
      slotId: string;
      label: string;
      prompt: string;
      answerKey: string;
      points: number;
    }> = [];
    for (const row of q.tableRows) {
      for (const cell of row.cells) {
        if (cell.blankId) {
          slots.push({
            slotId: cell.blankId,
            label: `Q${cell.blankNumber ?? q.number}`,
            prompt: `${q.prompt} — ${cell.text || 'Table blank'}`,
            answerKey: cell.answerKey || '',
            points: q.points || 1,
          });
        }
      }
    }
    if (slots.length > 0) return slots;
  }

  return [
    {
      slotId: q.id,
      label: `Q${q.number}`,
      prompt: q.prompt,
      answerKey: q.answerKey || '',
      points: q.points || 1,
    },
  ];
}

export function gradeSubmission(
  test: ExamTest,
  answers: Record<string, string>
): {
  results: QuestionResult[];
  rawScore: number;
  totalPoints: number;
  scaledScore: number;
  gradingStatus: 'graded' | 'pending_review';
} {
  const results: QuestionResult[] = [];
  let earnedTotal = 0;
  let maxTotal = 0;
  let hasPending = !test.hasAnswerKey;

  for (const section of test.sections) {
    for (const q of section.questions) {
      const slots = getQuestionAnswerSlots(q);
      for (const slot of slots) {
        const studentAnswer = answers[slot.slotId] ?? '';
        const expected = slot.answerKey.trim();
        maxTotal += slot.points;

        if (!test.hasAnswerKey || !expected || q.type === 'writing') {
          hasPending = true;
          const baseResult: QuestionResult = {
            questionId: slot.slotId,
            parentQuestionId: q.id,
            label: slot.label,
            prompt: slot.prompt,
            questionType: q.type,
            studentAnswer,
            expectedAnswer: expected,
            status: 'pending',
            earnedPoints: 0,
            maxPoints: slot.points,
            explanation: q.explanation,
          };
          if (q.type === 'writing') {
            baseResult.wordCount = countWords(studentAnswer);
            baseResult.revisedText = studentAnswer;
            baseResult.annotations = [];
            baseResult.rubricMode = q.writingRubric?.mode || 'single';
            baseResult.rubricScores = (q.writingRubric?.criteria || []).map(
              (c) => ({
                id: c.id,
                label: c.label,
                score: 0,
                maxPoints: c.maxPoints || test.maxScale,
              })
            );
          }
          results.push(baseResult);
          continue;
        }

        if (q.type === 'sentence_rewrite') {
          // Exact normalized check first; non-exact answers remain pending teacher's AI Verify click
          const isExact = matchesAnswerKey(studentAnswer, expected);
          if (isExact) {
            earnedTotal += slot.points;
            results.push({
              questionId: slot.slotId,
              parentQuestionId: q.id,
              label: slot.label,
              prompt: slot.prompt,
              questionType: q.type,
              studentAnswer,
              expectedAnswer: expected,
              status: 'correct',
              earnedPoints: slot.points,
              maxPoints: slot.points,
              explanation: q.explanation,
            });
          } else {
            hasPending = true;
            results.push({
              questionId: slot.slotId,
              parentQuestionId: q.id,
              label: slot.label,
              prompt: slot.prompt,
              questionType: q.type,
              studentAnswer,
              expectedAnswer: expected,
              status: 'pending',
              earnedPoints: 0,
              maxPoints: slot.points,
              explanation: q.explanation,
            });
          }
          continue;
        }

        const isCorrect = matchesAnswerKey(studentAnswer, expected);
        const earned = isCorrect ? slot.points : 0;
        earnedTotal += earned;

        results.push({
          questionId: slot.slotId,
          parentQuestionId: q.id,
          label: slot.label,
          prompt: slot.prompt,
          questionType: q.type,
          studentAnswer,
          expectedAnswer: expected,
          status: isCorrect ? 'correct' : 'incorrect',
          earnedPoints: earned,
          maxPoints: slot.points,
          explanation: q.explanation,
        });
      }
    }
  }

  const scaledScore = computeScaledScore(
    earnedTotal,
    maxTotal,
    test.maxScale,
    test.ieltsHalfBandRounding
  );

  return {
    results,
    rawScore: earnedTotal,
    totalPoints: maxTotal,
    scaledScore,
    gradingStatus: hasPending ? 'pending_review' : 'graded',
  };
}

export function recalculateSubmissionTotals(submission: Submission): Submission {
  const earnedTotal = submission.results.reduce(
    (sum, r) => sum + r.earnedPoints,
    0
  );
  const maxTotal = submission.results.reduce((sum, r) => sum + r.maxPoints, 0);
  const hasPending = submission.results.some((r) => r.status === 'pending');
  const scaledScore = computeScaledScore(
    earnedTotal,
    maxTotal,
    submission.maxScale,
    submission.ieltsHalfBandRounding
  );

  return {
    ...submission,
    rawScore: earnedTotal,
    totalPoints: maxTotal,
    scaledScore,
    gradingStatus: hasPending ? 'pending_review' : 'graded',
  };
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportSubmissionsToCsv(
  testTitle: string,
  submissions: Submission[]
): void {
  const headers = [
    'Student Name',
    'Student Email',
    'Scaled Score',
    'Max Scale',
    'Raw Score',
    'Total Points',
    'Percentage',
    'Completion Time',
    'Violations',
    'Status',
    'Submitted At',
  ];

  const rows = submissions.map((s) => {
    const pct =
      s.totalPoints > 0 ? `${Math.round((s.rawScore / s.totalPoints) * 100)}%` : '0%';
    return [
      s.studentName,
      s.studentEmail,
      formatScoreValue(s.scaledScore, s.ieltsHalfBandRounding),
      s.maxScale,
      s.rawScore,
      s.totalPoints,
      pct,
      formatDuration(s.elapsedSeconds),
      s.violationCount ?? 0,
      s.gradingStatus === 'graded' ? 'Graded' : 'Pending Review',
      new Date(s.submittedAt).toLocaleString(),
    ];
  });

  const csvContent = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = testTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'web-tutor-results';
  link.href = url;
  link.setAttribute('download', `${safeName}-submissions.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
