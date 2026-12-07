import type { WritingAnnotation, WritingCriterion, WritingRubricConfig } from '../types/exam';

export const DEFAULT_IELTS_WRITING_CRITERIA: WritingCriterion[] = [
  { id: 'ta_tr', label: 'Task Achievement / Response', maxPoints: 9 },
  { id: 'cc', label: 'Coherence & Cohesion', maxPoints: 9 },
  { id: 'lr', label: 'Lexical Resource', maxPoints: 9 },
  { id: 'gra', label: 'Grammatical Range & Accuracy', maxPoints: 9 },
];

export function createDefaultWritingRubric(
  mode: 'single' | 'ielts' | 'custom',
  maxScale = 9
): WritingRubricConfig {
  if (mode === 'ielts') {
    return {
      mode: 'ielts',
      criteria: DEFAULT_IELTS_WRITING_CRITERIA.map((c) => ({
        ...c,
        maxPoints: maxScale,
      })),
    };
  }
  if (mode === 'custom') {
    return {
      mode: 'custom',
      criteria: [
        { id: 'crit-content', label: 'Content & Ideas', maxPoints: maxScale },
        { id: 'crit-language', label: 'Language & Style', maxPoints: maxScale },
      ],
    };
  }
  return { mode: 'single', criteria: [] };
}

export interface TrackedDiffSegment {
  kind: 'equal' | 'delete' | 'insert';
  text: string;
  originalStart: number;
  originalEnd: number;
}

interface TextToken {
  text: string;
  start: number;
  end: number;
}

function tokenizeWithOffsets(input: string): TextToken[] {
  const tokens: TextToken[] = [];
  const regex = /\S+|\s+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    tokens.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

/**
 * Computes deterministic word/whitespace-level tracked changes between
 * original student text and teacher-revised text, retaining exact character
 * offsets in the original text for annotation overlay alignment.
 */
export function computeTrackedChanges(
  originalText: string,
  revisedText: string
): TrackedDiffSegment[] {
  if (!originalText && !revisedText) return [];
  if (originalText === revisedText) {
    return [
      {
        kind: 'equal',
        text: originalText,
        originalStart: 0,
        originalEnd: originalText.length,
      },
    ];
  }

  const origTokens = tokenizeWithOffsets(originalText);
  const revTokens = tokenizeWithOffsets(revisedText);

  const m = origTokens.length;
  const n = revTokens.length;

  // Guard against extreme token counts (> 2500 tokens) to keep UI instant
  if (m * n > 2_500_000) {
    return [
      ...(originalText
        ? [
            {
              kind: 'delete' as const,
              text: originalText,
              originalStart: 0,
              originalEnd: originalText.length,
            },
          ]
        : []),
      ...(revisedText
        ? [
            {
              kind: 'insert' as const,
              text: revisedText,
              originalStart: originalText.length,
              originalEnd: originalText.length,
            },
          ]
        : []),
    ];
  }

  const dp = new Uint32Array((m + 1) * (n + 1));
  const width = n + 1;

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (origTokens[i].text === revTokens[j].text) {
        dp[i * width + j] = dp[(i + 1) * width + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * width + j];
        const right = dp[i * width + (j + 1)];
        dp[i * width + j] = down >= right ? down : right;
      }
    }
  }

  const raw: TrackedDiffSegment[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (origTokens[i].text === revTokens[j].text) {
      raw.push({
        kind: 'equal',
        text: origTokens[i].text,
        originalStart: origTokens[i].start,
        originalEnd: origTokens[i].end,
      });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      raw.push({
        kind: 'delete',
        text: origTokens[i].text,
        originalStart: origTokens[i].start,
        originalEnd: origTokens[i].end,
      });
      i++;
    } else {
      const anchorPos =
        i < m ? origTokens[i].start : originalText.length;
      raw.push({
        kind: 'insert',
        text: revTokens[j].text,
        originalStart: anchorPos,
        originalEnd: anchorPos,
      });
      j++;
    }
  }

  while (i < m) {
    raw.push({
      kind: 'delete',
      text: origTokens[i].text,
      originalStart: origTokens[i].start,
      originalEnd: origTokens[i].end,
    });
    i++;
  }

  while (j < n) {
    raw.push({
      kind: 'insert',
      text: revTokens[j].text,
      originalStart: originalText.length,
      originalEnd: originalText.length,
    });
    j++;
  }

  // Merge adjacent segments of identical kind
  const merged: TrackedDiffSegment[] = [];
  for (const seg of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === seg.kind) {
      prev.text += seg.text;
      prev.originalEnd = seg.originalEnd;
    } else {
      merged.push({ ...seg });
    }
  }

  return merged;
}

export interface AnnotatedSlice {
  text: string;
  start: number;
  end: number;
  annotations: WritingAnnotation[];
}

/**
 * Splits a contiguous substring [rangeStart, rangeEnd) from originalText into
 * slices annotated by overlapping teacher highlights/comments/edits.
 */
export function sliceTextByAnnotations(
  text: string,
  rangeStart: number,
  annotations: WritingAnnotation[]
): AnnotatedSlice[] {
  const rangeEnd = rangeStart + text.length;
  if (!text) return [];

  const relevant = annotations.filter(
    (a) => a.endOffset > rangeStart && a.startOffset < rangeEnd
  );
  if (relevant.length === 0) {
    return [{ text, start: rangeStart, end: rangeEnd, annotations: [] }];
  }

  const boundaries = new Set<number>([rangeStart, rangeEnd]);
  for (const ann of relevant) {
    boundaries.add(Math.max(rangeStart, ann.startOffset));
    boundaries.add(Math.min(rangeEnd, ann.endOffset));
  }
  const sorted = Array.from(boundaries).sort((a, b) => a - b);

  const slices: AnnotatedSlice[] = [];
  for (let k = 0; k < sorted.length - 1; k++) {
    const s = sorted[k];
    const e = sorted[k + 1];
    if (e <= s) continue;
    const localStart = s - rangeStart;
    const localEnd = e - rangeStart;
    const active = relevant.filter(
      (a) => a.startOffset < e && a.endOffset > s
    );
    slices.push({
      text: text.slice(localStart, localEnd),
      start: s,
      end: e,
      annotations: active,
    });
  }

  return slices;
}

/**
 * Applies span-based 'edit' annotations deterministically to produce revisedText
 * when the teacher hasn't diverged manually, or applies a single edit cleanly.
 */
export function applyEditToText(
  currentRevised: string,
  originalText: string,
  startOffset: number,
  endOffset: number,
  replacementText: string
): string {
  const targetQuote = originalText.slice(startOffset, endOffset);
  if (!targetQuote) return currentRevised;

  if (currentRevised === originalText) {
    return (
      originalText.slice(0, startOffset) +
      replacementText +
      originalText.slice(endOffset)
    );
  }

  // Try matching near the same offset first
  const searchFrom = Math.max(0, startOffset - 40);
  const foundNear = currentRevised.indexOf(targetQuote, searchFrom);
  if (foundNear >= 0) {
    return (
      currentRevised.slice(0, foundNear) +
      replacementText +
      currentRevised.slice(foundNear + targetQuote.length)
    );
  }
  const foundAny = currentRevised.indexOf(targetQuote);
  if (foundAny >= 0) {
    return (
      currentRevised.slice(0, foundAny) +
      replacementText +
      currentRevised.slice(foundAny + targetQuote.length)
    );
  }
  return currentRevised;
}
